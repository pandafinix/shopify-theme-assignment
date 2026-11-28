const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');

function setupInventoryApp(handler) {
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

test('PUT /api/products/:id updates product fields, variant price, and sets inventory with @idempotent key', async () => {
  const { app, db, calls } = setupInventoryApp((query) => {
    if (query.includes('mutation productUpdate')) {
      return {
        data: {
          productUpdate: {
            product: {
              id: 'gid://shopify/Product/101',
              title: 'Updated Sweater',
              status: 'ACTIVE',
              variants: {
                edges: [
                  {
                    node: {
                      id: 'gid://shopify/ProductVariant/201',
                      price: '98.00',
                      inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }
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
                id: 'gid://shopify/ProductVariant/201',
                price: '89.00',
                compareAtPrice: '120.00',
                inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }
              }
            ],
            userErrors: []
          }
        }
      };
    }
    if (query.includes('mutation inventoryItemUpdate')) {
      return {
        data: {
          inventoryItemUpdate: { inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }, userErrors: [] }
        }
      };
    }
    if (query.includes('mutation inventorySetQuantities')) {
      return {
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: {
              id: 'gid://shopify/InventoryAdjustmentGroup/55',
              reason: 'correction',
              changes: [{ name: 'available', delta: 5, quantityAfterChange: 40 }]
            },
            userErrors: []
          }
        }
      };
    }
    throw new Error('Unexpected GraphQL operation: ' + query);
  });

  try {
    const res = await request(app)
      .put('/api/products/101')
      .set('Idempotency-Key', 'idem-put-01')
      .send({
        title: 'Updated Sweater',
        status: 'ACTIVE',
        variants: [{ id: '201', price: '89.00', compareAtPrice: '120.00' }],
        inventory: { locationId: 'gid://shopify/Location/99', quantity: 40 }
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.data.product.title, 'Updated Sweater');
    assert.equal(res.body.data.product.variants[0].price, '89.00');
    assert.equal(res.body.data.inventory.operation, 'inventorySetQuantities');
    assert.equal(res.body.data.inventory.locationId, 'gid://shopify/Location/99');

    const updateCall = calls.find((c) => c.query.includes('mutation productUpdate'));
    assert.ok(updateCall.variables.product);
    assert.equal(updateCall.variables.product.id, 'gid://shopify/Product/101');
  } finally {
    db.close();
  }
});

test('Inventory set falls back to inventoryActivate @idempotent when item is not stocked at location', async () => {
  const { app, db, calls } = setupInventoryApp((query) => {
    if (query.includes('query getProductById')) {
      return {
        data: {
          product: {
            id: 'gid://shopify/Product/101',
            title: 'Sweater',
            status: 'ACTIVE',
            variants: {
              edges: [
                {
                  node: {
                    id: 'gid://shopify/ProductVariant/201',
                    inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }
                  }
                }
              ]
            }
          }
        }
      };
    }
    if (query.includes('mutation inventoryItemUpdate')) {
      return {
        data: {
          inventoryItemUpdate: { inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }, userErrors: [] }
        }
      };
    }
    if (query.includes('mutation inventorySetQuantities')) {
      return {
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: null,
            userErrors: [{ field: ['input'], message: 'Inventory item is not stocked at this location' }]
          }
        }
      };
    }
    if (query.includes('mutation inventoryActivate')) {
      return {
        data: {
          inventoryActivate: {
            inventoryLevel: {
              id: 'gid://shopify/InventoryLevel/700',
              location: { id: 'gid://shopify/Location/99', name: 'Warehouse' },
              quantities: [{ name: 'available', quantity: 15 }]
            },
            userErrors: []
          }
        }
      };
    }
    throw new Error('Unexpected query');
  });

  try {
    const res = await request(app)
      .put('/api/products/101')
      .set('Idempotency-Key', 'idem-act-01')
      .send({
        inventory: { locationId: '99', quantity: 15 }
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.data.inventory.operation, 'inventoryActivate');
    const actCall = calls.find((c) => c.query.includes('mutation inventoryActivate'));
    assert.equal(actCall.variables.available, 15);
    assert.equal(actCall.variables.idempotencyKey, 'idem-act-01-activate');
  } finally {
    db.close();
  }
});

test('PUT /api/products/:id supports relative delta via inventoryAdjustQuantities @idempotent', async () => {
  const { app, db, calls } = setupInventoryApp((query) => {
    if (query.includes('query getProductById')) {
      return {
        data: {
          product: {
            id: 'gid://shopify/Product/101',
            title: 'Sweater',
            status: 'ACTIVE',
            variants: {
              edges: [
                {
                  node: {
                    id: 'gid://shopify/ProductVariant/201',
                    inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }
                  }
                }
              ]
            }
          }
        }
      };
    }
    if (query.includes('mutation inventoryItemUpdate')) {
      return {
        data: {
          inventoryItemUpdate: { inventoryItem: { id: 'gid://shopify/InventoryItem/301', tracked: true }, userErrors: [] }
        }
      };
    }
    if (query.includes('mutation inventoryAdjustQuantities')) {
      return {
        data: {
          inventoryAdjustQuantities: {
            inventoryAdjustmentGroup: {
              id: 'gid://shopify/InventoryAdjustmentGroup/88',
              reason: 'restock',
              changes: [{ name: 'available', delta: -3, quantityAfterChange: 12 }]
            },
            userErrors: []
          }
        }
      };
    }
    throw new Error('Unexpected query');
  });

  try {
    const res = await request(app)
      .put('/api/products/101')
      .set('Idempotency-Key', 'idem-adj-01')
      .send({
        inventory: { locationId: '99', delta: -3, reason: 'restock' }
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.data.inventory.operation, 'inventoryAdjustQuantities');
    const adjCall = calls.find((c) => c.query.includes('inventoryAdjustQuantities'));
    assert.equal(adjCall.variables.input.changes[0].delta, -3);
    assert.equal(adjCall.variables.idempotencyKey, 'idem-adj-01');
  } finally {
    db.close();
  }
});
