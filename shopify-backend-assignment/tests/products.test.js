const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');

function createMockContext(handler) {
  const calls = [];
  const shopifyClient = {
    async request(query, variables) {
      calls.push({ query, variables });
      return handler(query, variables, calls);
    }
  };
  const { app, db } = createApp({
    configOverrides: {
      shopDomain: 'test-store.myshopify.com',
      adminAccessToken: 'shpat_test_token',
      webhookSecret: 'test_webhook_secret',
      apiVersion: '2026-10',
      webhookDbPath: ':memory:',
      logLevel: 'error'
    },
    shopifyClient
  });
  return { app, db, calls };
}

test('GET /health reports 2026-10 API version and least-privilege scopes', async () => {
  const { app, db } = createMockContext(() => ({ data: {} }));
  try {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.apiVersion, '2026-10');
    assert.deepEqual(res.body.requiredScopes, [
      'read_products',
      'write_products',
      'read_inventory',
      'write_inventory',
      'read_locations'
    ]);
  } finally {
    db.close();
  }
});

test('GET /api/products supports cursor pagination and status filtering', async () => {
  const { app, db, calls } = createMockContext(() => ({
    data: {
      products: {
        pageInfo: {
          hasNextPage: true,
          hasPreviousPage: false,
          startCursor: 'cur_1',
          endCursor: 'cur_2'
        },
        edges: [
          {
            cursor: 'cur_1',
            node: {
              id: 'gid://shopify/Product/101',
              title: 'Merino Sweater',
              handle: 'merino-sweater',
              description: 'Warm wool knit',
              descriptionHtml: '<p>Warm wool knit</p>',
              status: 'ACTIVE',
              vendor: 'Northwind',
              productType: 'Apparel',
              tags: ['wool'],
              totalInventory: 12,
              createdAt: '2026-10-01T00:00:00Z',
              updatedAt: '2026-11-20T00:00:00Z',
              variants: {
                edges: [
                  {
                    node: {
                      id: 'gid://shopify/ProductVariant/201',
                      title: 'Default Title',
                      price: '98.00',
                      compareAtPrice: '120.00',
                      sku: 'NW-101',
                      inventoryQuantity: 12,
                      inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }
                    }
                  }
                ]
              }
            }
          }
        ]
      }
    }
  }));

  try {
    const res = await request(app).get('/api/products?first=5&after=cur_0&status=active');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].id, 'gid://shopify/Product/101');
    assert.equal(res.body.pageInfo.endCursor, 'cur_2');
    assert.equal(calls[0].variables.first, 5);
    assert.equal(calls[0].variables.after, 'cur_0');
    assert.equal(calls[0].variables.query, 'status:ACTIVE');
  } finally {
    db.close();
  }
});

test('GET /api/products validates pagination and status query params', async () => {
  const { app, db } = createMockContext(() => ({ data: {} }));
  try {
    const badStatus = await request(app).get('/api/products?status=INVALID');
    assert.equal(badStatus.status, 400);

    const bothCursors = await request(app).get('/api/products?first=5&last=5');
    assert.equal(bothCursors.status, 400);

    const outOfRange = await request(app).get('/api/products?first=100');
    assert.equal(outOfRange.status, 400);
  } finally {
    db.close();
  }
});

test('GET /api/products/:id normalizes numeric ID and returns 404 when absent', async () => {
  const { app, db, calls } = createMockContext((query, variables) => {
    if (variables.id.endsWith('/999')) {
      return { data: { product: null } };
    }
    return {
      data: {
        product: {
          id: variables.id,
          title: 'Found Product',
          status: 'ACTIVE',
          variants: { edges: [] }
        }
      }
    };
  });

  try {
    const ok = await request(app).get('/api/products/101');
    assert.equal(ok.status, 200);
    assert.equal(calls[0].variables.id, 'gid://shopify/Product/101');

    const missing = await request(app).get('/api/products/999');
    assert.equal(missing.status, 404);
  } finally {
    db.close();
  }
});

test('POST /api/products creates product (ProductCreateInput), updates variant price, and sets inventory via Inventory APIs', async () => {
  const { app, db, calls } = createMockContext((query) => {
    if (query.includes('mutation productCreate')) {
      return {
        data: {
          productCreate: {
            product: {
              id: 'gid://shopify/Product/555',
              title: 'Canvas Tote',
              status: 'DRAFT',
              tags: ['bag'],
              variants: {
                edges: [
                  {
                    node: {
                      id: 'gid://shopify/ProductVariant/666',
                      title: 'Default Title',
                      price: '0.00',
                      inventoryItem: { id: 'gid://shopify/InventoryItem/777', tracked: false }
                    }
                  }
                ]
              }
            },
            userErrors: []
          }
        }
      };
    }
    if (query.includes('mutation productVariantsBulkUpdate')) {
      return {
        data: {
          productVariantsBulkUpdate: {
            productVariants: [
              {
                id: 'gid://shopify/ProductVariant/666',
                title: 'Default Title',
                price: '145.00',
                compareAtPrice: null,
                sku: 'TOTE-1',
                inventoryItem: { id: 'gid://shopify/InventoryItem/777', tracked: true }
              }
            ],
            userErrors: []
          }
        }
      };
    }
    if (query.includes('query getLocations')) {
      return {
        data: {
          locations: {
            edges: [{ node: { id: 'gid://shopify/Location/888', name: 'Main WH', isActive: true } }]
          }
        }
      };
    }
    if (query.includes('mutation inventoryItemUpdate')) {
      return {
        data: {
          inventoryItemUpdate: { inventoryItem: { id: 'gid://shopify/InventoryItem/777', tracked: true }, userErrors: [] }
        }
      };
    }
    if (query.includes('mutation inventorySetQuantities')) {
      return {
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: {
              id: 'gid://shopify/InventoryAdjustmentGroup/1',
              reason: 'correction',
              changes: [{ name: 'available', delta: 30, quantityAfterChange: 30 }]
            },
            userErrors: []
          }
        }
      };
    }
    throw new Error('Unexpected query: ' + query);
  });

  try {
    const res = await request(app)
      .post('/api/products')
      .set('Idempotency-Key', 'req-key-123')
      .send({
        title: 'Canvas Tote',
        vendor: 'Harbor',
        productType: 'Bags',
        status: 'DRAFT',
        tags: ['bag'],
        variant: { price: '145.00', sku: 'TOTE-1' },
        inventory: { quantity: 30 }
      });

    assert.equal(res.status, 201);
    assert.equal(res.body.data.product.id, 'gid://shopify/Product/555');
    assert.equal(res.body.data.product.variants[0].price, '145.00');
    assert.equal(res.body.data.inventory.operation, 'inventorySetQuantities');
    assert.equal(res.body.data.inventory.locationId, 'gid://shopify/Location/888');
    assert.equal(res.body.data.inventory.idempotencyKey, 'req-key-123');

    // Verify ProductCreateInput variable name `product` (2026-10)
    assert.ok(calls[0].variables.product);
    assert.equal(calls[0].variables.product.title, 'Canvas Tote');

    // Verify @idempotent key passed to inventorySetQuantities
    const invSetCall = calls.find((c) => c.query.includes('inventorySetQuantities'));
    assert.equal(invSetCall.variables.idempotencyKey, 'req-key-123');
    assert.equal(invSetCall.variables.input.ignoreCompareQuantity, true);
  } finally {
    db.close();
  }
});

test('POST and PUT reject direct inventoryQuantity mutation on product/variant with 422', async () => {
  const { app, db } = createMockContext(() => ({ data: {} }));
  try {
    const postRes = await request(app)
      .post('/api/products')
      .send({ title: 'Bad Product', inventoryQuantity: 10 });
    assert.equal(postRes.status, 422);

    const putRes = await request(app)
      .put('/api/products/101')
      .send({ variants: [{ id: '201', inventoryQuantity: 10 }] });
    assert.equal(putRes.status, 422);
  } finally {
    db.close();
  }
});

test('DELETE /api/products/:id deletes a product via productDelete mutation', async () => {
  const { app, db, calls } = createMockContext(() => ({
    data: {
      productDelete: {
        deletedProductId: 'gid://shopify/Product/555',
        userErrors: []
      }
    }
  }));

  try {
    const res = await request(app).delete('/api/products/555');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.deletedProductId, 'gid://shopify/Product/555');
    assert.equal(calls[0].variables.input.id, 'gid://shopify/Product/555');
  } finally {
    db.close();
  }
});
