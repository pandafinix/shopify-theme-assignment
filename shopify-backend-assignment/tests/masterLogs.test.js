const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { createApp } = require('../src/app');
const { encryptSecret, decryptSecret } = require('../src/utils/crypto');

const MASTER_ADMIN_KEY = 'master_admin_test_key_2026';
const MASTER_ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const DEPLOY_SECRET = 'ci_cd_deployment_secret_2026';

function signShopify(rawBody, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(Buffer.from(rawBody, 'utf8'))
    .digest('base64');
}

function signGithubHex(rawBody, secret) {
  return (
    'sha256=' +
    crypto.createHmac('sha256', secret).update(Buffer.from(rawBody, 'utf8')).digest('hex')
  );
}

function createMasterTestApp() {
  return createApp({
    configOverrides: {
      shopDomain: 'primary-dev.myshopify.com',
      adminAccessToken: 'shpat_test',
      webhookSecret: 'part2_secret',
      apiVersion: '2026-10',
      webhookDbPath: ':memory:',
      masterEncryptionKey: MASTER_ENC_KEY,
      masterAdminKey: MASTER_ADMIN_KEY,
      deploymentWebhookSecret: DEPLOY_SECRET,
      logLevel: 'error'
    }
  });
}

test('AES-256-GCM encrypts/decrypts secrets and fails loudly in production if key missing', () => {
  const cipher = encryptSecret('shpss_live_secret_123', MASTER_ENC_KEY, 'production');
  assert.ok(cipher.startsWith('aes-256-gcm:v1:'));
  assert.equal(cipher.includes('shpss_live_secret_123'), false);
  assert.equal(decryptSecret(cipher, MASTER_ENC_KEY, 'production'), 'shpss_live_secret_123');

  assert.throws(
    () => encryptSecret('secret', '', 'production'),
    (err) => err.statusCode === 503
  );
});

test('Multi-store onboarding, encrypted secrets at rest, and strict tenant authorization', async () => {
  const { app, db } = createMasterTestApp();

  try {
    // Connect Store A & Store B
    const resA = await request(app)
      .post('/api/stores/connect')
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY)
      .send({
        storeName: 'Northwind Apparel',
        shopDomain: 'northwind-dev.myshopify.com',
        webhookSecret: 'secret_store_a',
        accessToken: 'shpat_store_a_token'
      });
    assert.equal(resA.status, 201);
    const storeA = resA.body.data;
    const keyA = resA.body.credentials.storeApiKey;

    const resB = await request(app)
      .post('/api/stores/connect')
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY)
      .send({
        storeName: 'Harbor Ceramics',
        shopDomain: 'harbor-dev.myshopify.com',
        webhookSecret: 'secret_store_b'
      });
    assert.equal(resB.status, 201);
    const storeB = resB.body.data;
    const keyB = resB.body.credentials.storeApiKey;

    // Verify DB stores AES-256-GCM ciphertext & SHA-256 key hash (no plaintext secrets)
    const rawRowA = db.prepare('SELECT * FROM stores WHERE id = ?').get(storeA.id);
    assert.ok(rawRowA.encrypted_webhook_secret.startsWith('aes-256-gcm:v1:'));
    assert.ok(rawRowA.encrypted_access_token.startsWith('aes-256-gcm:v1:'));
    assert.equal(rawRowA.encrypted_webhook_secret.includes('secret_store_a'), false);
    assert.notEqual(rawRowA.api_key_hash, keyA);

    // Unauthenticated read rejected with 401
    const unauth = await request(app).get('/api/activities');
    assert.equal(unauth.status, 401);

    // Send webhook for Store A and Store B
    const payloadA = JSON.stringify({
      id: 1001,
      title: 'Wool Sweater',
      status: 'active',
      updated_at: '2026-11-27T10:00:00Z'
    });
    const whA = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Webhook-Id', 'wh-a-1')
      .set('X-Shopify-Hmac-Sha256', signShopify(payloadA, 'secret_store_a'))
      .send(payloadA);
    assert.equal(whA.status, 200);
    const actAId = whA.body.activity.id;

    const payloadB = JSON.stringify({
      id: 2001,
      title: 'Winter Ceramics',
      handle: 'winter-ceramics',
      updated_at: '2026-11-27T11:00:00Z'
    });
    const whB = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'harbor-dev.myshopify.com')
      .set('X-Shopify-Topic', 'collections/create')
      .set('X-Shopify-Webhook-Id', 'wh-b-1')
      .set('X-Shopify-Hmac-Sha256', signShopify(payloadB, 'secret_store_b'))
      .send(payloadB);
    assert.equal(whB.status, 200);
    const actBId = whB.body.activity.id;

    // Tenant Key A sees ONLY Store A
    const listA = await request(app)
      .get('/api/activities')
      .set('X-Store-Key', keyA);
    assert.equal(listA.status, 200);
    assert.equal(listA.body.data.length, 1);
    assert.equal(listA.body.data[0].storeId, storeA.id);

    // Tenant Key A cannot filter to Store B (403 Forbidden)
    const crossFilter = await request(app)
      .get(`/api/activities?storeId=${storeB.id}`)
      .set('X-Store-Key', keyA);
    assert.equal(crossFilter.status, 403);

    // Tenant Key A cannot read Store B's activity detail (403 Forbidden)
    const crossDetail = await request(app)
      .get(`/api/activities/${actBId}`)
      .set('X-Store-Key', keyA);
    assert.equal(crossDetail.status, 403);

    // Tenant Key B can read Store B's detail
    const okDetailB = await request(app)
      .get(`/api/activities/${actBId}`)
      .set('X-Store-Key', keyB);
    assert.equal(okDetailB.status, 200);

    // Tenant Key A GET /api/stores only returns Store A
    const storesA = await request(app)
      .get('/api/stores')
      .set('X-Store-Key', keyA);
    assert.equal(storesA.status, 200);
    assert.equal(storesA.body.count, 1);
    assert.equal(storesA.body.data[0].id, storeA.id);
    assert.equal(storesA.body.data[0].encryptedWebhookSecret, undefined);

    // Master Admin Key sees both stores
    const masterList = await request(app)
      .get('/api/activities')
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY);
    assert.equal(masterList.status, 200);
    assert.equal(masterList.body.data.length, 2);

    // Disconnect Store A blocks subsequent webhook ingestion
    const disc = await request(app)
      .post(`/api/stores/${storeA.id}/disconnect`)
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY);
    assert.equal(disc.status, 200);
    assert.equal(disc.body.data.installationStatus, 'disconnected');

    const blockedWh = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Webhook-Id', 'wh-a-2')
      .set('X-Shopify-Hmac-Sha256', signShopify(payloadA, 'secret_store_a'))
      .send(payloadA);
    assert.equal(blockedWh.status, 404);

    // Store A key is also revoked on disconnect (401)
    const revokedRead = await request(app)
      .get(`/api/activities/${actAId}`)
      .set('X-Store-Key', keyA);
    assert.equal(revokedRead.status, 401);
  } finally {
    db.close();
  }
});

test('Snapshot diffs, out-of-order handling, IST conversion, unknown actor, CI deployment events, and CSV export', async () => {
  const { app, db } = createMasterTestApp();

  try {
    const conn = await request(app)
      .post('/api/stores/connect')
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY)
      .send({
        storeName: 'Northwind Apparel',
        shopDomain: 'northwind-dev.myshopify.com',
        webhookSecret: 'secret_a'
      });
    assert.equal(conn.status, 201);

    // 1. First product update at 10:00:00 UTC -> 15:30:00 IST, partial_after_only, unknown actor
    const p1 = JSON.stringify({
      id: 500,
      title: 'Merino Scarf',
      status: 'draft',
      vendor: 'Northwind',
      variants: [{ id: 1, title: 'Default', price: '45.00' }],
      updated_at: '2026-11-27T10:00:00Z'
    });
    const r1 = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Webhook-Id', 'ev-1')
      .set('X-Shopify-Hmac-Sha256', signShopify(p1, 'secret_a'))
      .send(p1);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.activity.eventTimestampIst, '2026-11-27 15:30:00 IST');
    assert.equal(r1.body.activity.actorName, 'Unknown / not supplied by event source');
    assert.equal(r1.body.activity.actorType, 'unknown');
    assert.equal(r1.body.activity.attributionStatus, 'unknown');
    assert.equal(r1.body.activity.diffStatus, 'partial_after_only');

    // Duplicate delivery returns duplicate: true
    const dup = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Webhook-Id', 'ev-1')
      .set('X-Shopify-Hmac-Sha256', signShopify(p1, 'secret_a'))
      .send(p1);
    assert.equal(dup.status, 200);
    assert.equal(dup.body.duplicate, true);

    // 2. Second product update at 10:15:00 UTC -> computes field-level diff!
    const p2 = JSON.stringify({
      id: 500,
      title: 'Merino Wool Scarf',
      status: 'active',
      vendor: 'Northwind',
      variants: [{ id: 1, title: 'Default', price: '55.00' }],
      updated_at: '2026-11-27T10:15:00Z'
    });
    const r2 = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Webhook-Id', 'ev-2')
      .set('X-Shopify-Hmac-Sha256', signShopify(p2, 'secret_a'))
      .send(p2);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.activity.diffStatus, 'available');
    assert.deepEqual(r2.body.activity.changedFields.sort(), ['status', 'title', 'variants']);
    assert.equal(r2.body.activity.previousValues.title, 'Merino Scarf');
    assert.equal(r2.body.activity.updatedValues.title, 'Merino Wool Scarf');
    assert.equal(r2.body.activity.previousValues.status, 'DRAFT');
    assert.equal(r2.body.activity.updatedValues.status, 'ACTIVE');

    // 3. Out-of-order late event at 09:50:00 UTC -> flagged isOutOfOrder: true & diffStatus: unavailable
    const pLate = JSON.stringify({
      id: 500,
      title: 'Old Draft Title',
      status: 'draft',
      updated_at: '2026-11-27T09:50:00Z'
    });
    const rLate = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Webhook-Id', 'ev-late')
      .set('X-Shopify-Hmac-Sha256', signShopify(pLate, 'secret_a'))
      .send(pLate);
    assert.equal(rLate.status, 200);
    assert.equal(rLate.body.activity.isOutOfOrder, true);
    assert.equal(rLate.body.activity.diffStatus, 'unavailable');

    // 4. Discount event (3rd Shopify category)
    const d1 = JSON.stringify({
      admin_graphql_api_id: 'gid://shopify/DiscountCodeNode/777',
      title: '=WINTER20',
      status: 'ACTIVE',
      created_at: '2026-11-27T11:00:00Z'
    });
    const rd1 = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'discounts/create')
      .set('X-Shopify-Webhook-Id', 'ev-disc-1')
      .set('X-Shopify-Hmac-Sha256', signShopify(d1, 'secret_a'))
      .send(d1);
    assert.equal(rd1.status, 200);
    assert.equal(rd1.body.activity.category, 'discounts');
    assert.equal(rd1.body.activity.action, 'created');

    // 5. CI/CD Deployment webhook event (themes_and_code with verified author)
    const depPayload = JSON.stringify({
      shopDomain: 'northwind-dev.myshopify.com',
      repository: 'pandafinix/shopify-theme-assignment',
      branch: 'main',
      commitSha: 'abcdef1234567890',
      commitMessage: 'Update listing card spacing',
      targetThemeId: '123456789',
      author: 'pandafinix',
      deployedAt: '2026-11-27T11:30:00Z'
    });
    const rDep = await request(app)
      .post('/api/webhooks/deployments')
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Delivery', 'gh-del-1')
      .set('X-Hub-Signature-256', signGithubHex(depPayload, DEPLOY_SECRET))
      .send(depPayload);
    assert.equal(rDep.status, 200);
    assert.equal(rDep.body.activity.category, 'themes_and_code');
    assert.equal(rDep.body.activity.sourceSurface, 'git_ci_cd');
    assert.equal(rDep.body.activity.actorName, 'pandafinix');
    assert.equal(rDep.body.activity.attributionStatus, 'verified');

    // 6. Invalid HMAC records dead_letter delivery
    const badHmac = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Shop-Domain', 'northwind-dev.myshopify.com')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Webhook-Id', 'ev-bad')
      .set('X-Shopify-Hmac-Sha256', 'invalid_hmac')
      .send(p1);
    assert.equal(badHmac.status, 401);

    // Verify summary counts
    const summaryRes = await request(app)
      .get('/api/activities/summary')
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY);
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.body.data.totalEvents, 5);
    assert.equal(summaryRes.body.data.unknownActorEvents, 4);
    assert.equal(summaryRes.body.data.outOfOrderEvents, 1);
    assert.equal(summaryRes.body.data.deadLetterDeliveries, 1);

    // Verify filtering & CSV export (including formula injection neutralization on =WINTER20)
    const filtered = await request(app)
      .get('/api/activities?category=themes_and_code&search=abcdef1')
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY);
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.data.length, 1);

    const csvRes = await request(app)
      .get('/api/activities/export')
      .set('X-Master-Admin-Key', MASTER_ADMIN_KEY);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers['content-type'], /text\/csv/);
    assert.match(csvRes.text, /2026-11-27 15:30:00 IST/);
    assert.match(csvRes.text, /'=WINTER20/);

    // Dashboard serves HTML
    const dash = await request(app).get('/dashboard');
    assert.equal(dash.status, 200);
    assert.match(dash.headers['content-type'], /text\/html/);
    assert.match(dash.text, /Shopify Centralized Master Logs/);
  } finally {
    db.close();
  }
});
