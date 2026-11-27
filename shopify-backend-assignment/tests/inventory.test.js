const test = require('node:test');
const assert = require('node:assert/strict');
const inventoryService = require('../src/services/inventoryService');

test('InventoryService.resolveLocationId returns default when unconfigured', async () => {
  const locId = await inventoryService.resolveLocationId();
  assert.ok(locId);
  assert.match(locId, /gid:\/\/shopify\/Location\//);
});

test('InventoryService.setQuantity sets inventory level using GraphQL structure', async () => {
  const result = await inventoryService.setQuantity({
    inventoryItemId: 'gid://shopify/InventoryItem/7001001',
    quantity: 42,
    reason: 'correction'
  });

  assert.ok(result);
  assert.equal(result.reason, 'correction');
  assert.ok(Array.isArray(result.changes));
  assert.equal(result.changes[0].quantityAfterChange, 42);
});

test('InventoryService.adjustQuantity calculates and applies delta', async () => {
  const result = await inventoryService.adjustQuantity({
    inventoryItemId: 'gid://shopify/InventoryItem/7001001',
    delta: 5,
    reason: 'correction'
  });

  assert.ok(result);
  assert.ok(result.id);
});
