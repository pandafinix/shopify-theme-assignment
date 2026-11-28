const crypto = require('node:crypto');
const { GET_LOCATIONS_QUERY } = require('../graphql/queries');
const {
  INVENTORY_ITEM_UPDATE_MUTATION,
  INVENTORY_ACTIVATE_MUTATION,
  INVENTORY_SET_QUANTITIES_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION
} = require('../graphql/mutations');
const { UnprocessableEntityError } = require('../utils/errors');

function toGid(resourceType, value) {
  const str = String(value).trim();
  return str.startsWith('gid://') ? str : `gid://shopify/${resourceType}/${str}`;
}

function createInventoryService({ shopifyClient, logger }) {
  async function resolveLocationId(explicitLocationId) {
    if (explicitLocationId) {
      return toGid('Location', explicitLocationId);
    }

    const res = await shopifyClient.request(GET_LOCATIONS_QUERY, { first: 10 });
    const locations = (res.data?.locations?.edges || []).map((e) => e.node);
    const active = locations.find((loc) => loc.isActive) || locations[0];

    if (!active) {
      throw new UnprocessableEntityError(
        'No active Shopify fulfillment location found for inventory operation'
      );
    }
    return active.id;
  }

  async function ensureTracked(inventoryItemId) {
    const res = await shopifyClient.request(INVENTORY_ITEM_UPDATE_MUTATION, {
      id: inventoryItemId,
      input: { tracked: true }
    });
    const userErrors = res.data?.inventoryItemUpdate?.userErrors || [];
    if (userErrors.length > 0) {
      throw new UnprocessableEntityError('Failed to enable inventory tracking', userErrors);
    }
    return res.data?.inventoryItemUpdate?.inventoryItem;
  }

  async function setQuantity({
    inventoryItemId,
    locationId,
    quantity,
    reason = 'correction',
    idempotencyKey = crypto.randomUUID()
  }) {
    const itemGid = toGid('InventoryItem', inventoryItemId);
    const resolvedLocationId = await resolveLocationId(locationId);

    await ensureTracked(itemGid);

    const setRes = await shopifyClient.request(INVENTORY_SET_QUANTITIES_MUTATION, {
      idempotencyKey,
      input: {
        reason,
        name: 'available',
        ignoreCompareQuantity: true,
        quantities: [
          {
            inventoryItemId: itemGid,
            locationId: resolvedLocationId,
            quantity: Number(quantity)
          }
        ]
      }
    });

    const userErrors = setRes.data?.inventorySetQuantities?.userErrors || [];
    if (userErrors.length === 0) {
      return {
        operation: 'inventorySetQuantities',
        idempotencyKey,
        locationId: resolvedLocationId,
        inventoryItemId: itemGid,
        adjustmentGroup: setRes.data?.inventorySetQuantities?.inventoryAdjustmentGroup
      };
    }

    const notStocked = userErrors.some((e) =>
      /not stocked|not active|inventory level|location/i.test(e.message || '')
    );

    if (!notStocked) {
      throw new UnprocessableEntityError('Shopify inventorySetQuantities failed', userErrors);
    }

    logger.info('Inventory item not yet stocked at location; invoking inventoryActivate', {
      inventoryItemId: itemGid,
      locationId: resolvedLocationId
    });

    const activateKey = `${idempotencyKey}-activate`;
    const actRes = await shopifyClient.request(INVENTORY_ACTIVATE_MUTATION, {
      inventoryItemId: itemGid,
      locationId: resolvedLocationId,
      available: Number(quantity),
      idempotencyKey: activateKey
    });

    const actErrors = actRes.data?.inventoryActivate?.userErrors || [];
    if (actErrors.length > 0) {
      throw new UnprocessableEntityError('Shopify inventoryActivate failed', actErrors);
    }

    return {
      operation: 'inventoryActivate',
      idempotencyKey: activateKey,
      locationId: resolvedLocationId,
      inventoryItemId: itemGid,
      inventoryLevel: actRes.data?.inventoryActivate?.inventoryLevel
    };
  }

  async function adjustQuantity({
    inventoryItemId,
    locationId,
    delta,
    reason = 'correction',
    idempotencyKey = crypto.randomUUID()
  }) {
    const itemGid = toGid('InventoryItem', inventoryItemId);
    const resolvedLocationId = await resolveLocationId(locationId);

    await ensureTracked(itemGid);

    const res = await shopifyClient.request(INVENTORY_ADJUST_QUANTITIES_MUTATION, {
      idempotencyKey,
      input: {
        reason,
        name: 'available',
        changes: [
          {
            inventoryItemId: itemGid,
            locationId: resolvedLocationId,
            delta: Number(delta)
          }
        ]
      }
    });

    const userErrors = res.data?.inventoryAdjustQuantities?.userErrors || [];
    if (userErrors.length > 0) {
      throw new UnprocessableEntityError('Shopify inventoryAdjustQuantities failed', userErrors);
    }

    return {
      operation: 'inventoryAdjustQuantities',
      idempotencyKey,
      locationId: resolvedLocationId,
      inventoryItemId: itemGid,
      adjustmentGroup: res.data?.inventoryAdjustQuantities?.inventoryAdjustmentGroup
    };
  }

  return {
    resolveLocationId,
    setQuantity,
    adjustQuantity
  };
}

module.exports = {
  createInventoryService,
  toGid
};
