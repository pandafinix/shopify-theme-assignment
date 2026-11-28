const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { createApp } = require('../src/app');

const SECRET = 'super_secret_shopify_webhook_key';

function signRawBody(rawString, secret = SECRET) {
  return crypto
    .createHmac('sha256', secret)
    .update(Buffer.from(rawString, 'utf8'))
    .digest('base64');
}

function createTestWebhookApp(dbPath = ':memory:') {
  return createApp({
    configOverrides: {
      shopDomain: 'test-store.myshopify.com',
      adminAccessToken: 'shpat_test_token',
      webhookSecret: SECRET,
      apiVersion: '2026-10',
      webhookDbPath: dbPath,
      logLevel: 'error'
    }
  });
}

test('Route-scoped raw body preserves exact whitespace bytes for HMAC verification', async () => {
  const { app, db } = createTestWebhookApp();
  // Pretty-printed JSON with extra whitespace: if express.json() parsed & re-stringified first, HMAC would fail!
  const rawPayload = '{\n  "id": 8001001,\n  "title":   "Merino Crewneck",\n  "status": "active"\n}';
  const hmac = signRawBody(rawPayload);

  try {
    const res = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', hmac)
      .set('X-Shopify-Webhook-Id', 'wh-raw-001')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', 'test-store.myshopify.com')
      .send(rawPayload);

    assert.equal(res.status, 200);
    assert.equal(res.body.received, true);
    assert.equal(res.body.duplicate, false);
    assert.equal(res.body.event.productId, '8001001');
  } finally {
    db.close();
  }
});

test('Rejects missing, invalid, malformed JSON, and invalid payload webhooks cleanly', async () => {
  const { app, db } = createTestWebhookApp();
  const validPayload = JSON.stringify({ id: 8001001, title: 'Sweater' });

  try {
    const missingSig = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .send(validPayload);
    assert.equal(missingSig.status, 401);

    const wrongSig = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', signRawBody(validPayload, 'wrong_secret'))
      .send(validPayload);
    assert.equal(wrongSig.status, 401);

    const badJson = '{broken-json';
    const invalidJsonRes = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', signRawBody(badJson))
      .send(badJson);
    assert.equal(invalidJsonRes.status, 400);

    const missingFields = JSON.stringify({ status: 'active' });
    const unprocessable = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', signRawBody(missingFields))
      .send(missingFields);
    assert.equal(unprocessable.status, 422);
  } finally {
    db.close();
  }
});

test('Webhook idempotency and SQLite persistence survive process/app restart', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopify-wh-test-'));
  const dbFile = path.join(tempDir, 'webhooks.sqlite');
  const rawPayload = JSON.stringify({
    id: 9001,
    admin_graphql_api_id: 'gid://shopify/Product/9001',
    title: 'Waxed Canvas Pack',
    status: 'active',
    updated_at: '2026-11-27T12:00:00Z'
  });
  const hmac = signRawBody(rawPayload);

  try {
    // Instance 1 receives first delivery
    const instance1 = createTestWebhookApp(dbFile);
    const first = await request(instance1.app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', hmac)
      .set('X-Shopify-Webhook-Id', 'wh-persist-01')
      .send(rawPayload);
    assert.equal(first.status, 200);
    assert.equal(first.body.duplicate, false);
    instance1.db.close();

    // Instance 2 starts fresh pointing at the same SQLite file (simulating restart)
    const instance2 = createTestWebhookApp(dbFile);
    const duplicate = await request(instance2.app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', hmac)
      .set('X-Shopify-Webhook-Id', 'wh-persist-01')
      .send(rawPayload);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.body.duplicate, true);

    const eventsRes = await request(instance2.app).get('/api/webhooks/events');
    assert.equal(eventsRes.status, 200);
    assert.equal(eventsRes.body.count, 1);
    assert.equal(eventsRes.body.data[0].webhookId, 'wh-persist-01');
    instance2.db.close();
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
