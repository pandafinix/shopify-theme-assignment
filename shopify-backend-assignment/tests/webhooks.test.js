const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const app = require('../src/app');
const env = require('../src/config/env');

let server;
let baseUrl;

function computeHmac(secret, rawBody) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
}

test.before((t, done) => {
  server = http.createServer(app);
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    baseUrl = `http://127.0.0.1:${port}`;
    done();
  });
});

test.after((t, done) => {
  server.close(done);
});

test('POST /api/webhooks/products-update rejects request without HMAC header (401)', async () => {
  const payload = JSON.stringify({ id: 8001001, title: 'Test Product' });
  const res = await fetch(`${baseUrl}/api/webhooks/products-update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload
  });

  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error, 'Unauthorized');
  assert.match(body.message, /missing hmac/i);
});

test('POST /api/webhooks/products-update rejects request with invalid HMAC (401)', async () => {
  const payload = JSON.stringify({ id: 8001001, title: 'Test Product' });
  const res = await fetch(`${baseUrl}/api/webhooks/products-update`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Hmac-Sha256': 'd3JvbmdfaG1hY192YWx1ZQ=='
    },
    body: payload
  });

  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error, 'Unauthorized');
  assert.match(body.message, /invalid webhook hmac/i);
});

test('POST /api/webhooks/products-update processes valid webhook with correct HMAC (200)', async () => {
  const payload = JSON.stringify({
    id: 8001001,
    title: 'Artisan Wool Duffel - Updated',
    vendor: 'Atelier Craft',
    status: 'active',
    variants: [{ id: 9001001, price: '240.00' }]
  });

  const hmac = computeHmac(env.SHOPIFY_WEBHOOK_SECRET, payload);
  const webhookId = `whk_${Date.now()}_test1`;

  const res = await fetch(`${baseUrl}/api/webhooks/products-update`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Hmac-Sha256': hmac,
      'X-Shopify-Topic': 'products/update',
      'X-Shopify-Shop-Domain': 'test-shop.myshopify.com',
      'X-Shopify-Webhook-Id': webhookId
    },
    body: payload
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.status, 'processed');
  assert.equal(body.event.resourceId, 8001001);
});

test('POST /api/webhooks/products-update provides idempotency against duplicate deliveries', async () => {
  const payload = JSON.stringify({
    id: 8001002,
    title: 'Beanie - Stock Change',
    status: 'active'
  });

  const hmac = computeHmac(env.SHOPIFY_WEBHOOK_SECRET, payload);
  const webhookId = `whk_idempotency_test_${Date.now()}`;

  // First delivery
  const res1 = await fetch(`${baseUrl}/api/webhooks/products-update`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Hmac-Sha256': hmac,
      'X-Shopify-Topic': 'products/update',
      'X-Shopify-Shop-Domain': 'test-shop.myshopify.com',
      'X-Shopify-Webhook-Id': webhookId
    },
    body: payload
  });
  assert.equal(res1.status, 200);
  const body1 = await res1.json();
  assert.equal(body1.status, 'processed');

  // Second delivery with identical webhookId
  const res2 = await fetch(`${baseUrl}/api/webhooks/products-update`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Hmac-Sha256': hmac,
      'X-Shopify-Topic': 'products/update',
      'X-Shopify-Shop-Domain': 'test-shop.myshopify.com',
      'X-Shopify-Webhook-Id': webhookId
    },
    body: payload
  });
  assert.equal(res2.status, 200);
  const body2 = await res2.json();
  assert.equal(body2.status, 'duplicate_ignored');
  assert.match(body2.message, /already processed/i);
});
