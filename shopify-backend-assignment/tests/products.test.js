const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const app = require('../src/app');

let server;
let baseUrl;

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

test('GET /health returns healthy status and API version', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'healthy');
  assert.equal(body.apiVersion, '2025-01');
});

test('GET /api/products returns paginated products list', async () => {
  const res = await fetch(`${baseUrl}/api/products?first=5`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.data));
  assert.ok(body.pageInfo);
  assert.ok(body.data.length > 0);
  assert.ok(body.data[0].id);
  assert.ok(body.data[0].title);
  assert.ok(Array.isArray(body.data[0].variants));
});

test('GET /api/products with status filter', async () => {
  const res = await fetch(`${baseUrl}/api/products?status=ACTIVE`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.meta.statusFilter, 'ACTIVE');
});

test('POST /api/products validation: rejects when title is missing', async () => {
  const res = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vendor: 'Acme', status: 'ACTIVE' })
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'Validation Error');
  assert.match(body.message, /title.*required/i);
});

test('POST /api/products validation: rejects invalid status', async () => {
  const res = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Sample Shirt', status: 'INVALID_STATUS' })
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.message, /invalid product status/i);
});

test('POST /api/products creates a product successfully', async () => {
  const payload = {
    title: 'Minimalist Oxford Shirt',
    description: '100% organic cotton tailored button-down.',
    vendor: 'Studio Tailors',
    productType: 'Apparel',
    status: 'ACTIVE',
    tags: ['oxford', 'cotton', 'shirt']
  };

  const res = await fetch(`${baseUrl}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.ok(body.data.id);
  assert.equal(body.data.title, payload.title);
});

test('PUT /api/products/:id updates product fields, pricing, and inventory', async () => {
  const productId = '8001001';
  const updatePayload = {
    title: 'Updated Duffel Title',
    status: 'ACTIVE',
    variants: [
      {
        id: '9001001',
        price: '235.00',
        compareAtPrice: '275.00'
      }
    ],
    inventory: {
      inventoryItemId: '7001001',
      quantity: 50,
      reason: 'correction'
    }
  };

  const res = await fetch(`${baseUrl}/api/products/${productId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updatePayload)
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.ok(body.data);
  assert.ok(body.inventoryAdjustment);
});
