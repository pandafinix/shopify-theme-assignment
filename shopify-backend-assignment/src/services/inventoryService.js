const shopifyClient = require('./shopifyClient');
const {
  INVENTORY_SET_QUANTITIES_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION
} = require('../graphql/mutations');
const { GET_LOCATIONS_QUERY } = require('../graphql/queries');
const env = require('../config/env');
const logger = require('../utils/logger');

class InventoryService {
  /**
   * Resolves an active location ID for inventory assignments
   */
  async resolveLocationId(providedLocationId) {
    if (providedLocationId) return providedLocationId;
    if (env.SHOPIFY_LOCATION_ID) return env.SHOPIFY_LOCATION_ID;

    try {
      const result = await shopifyClient.request(GET_LOCATIONS_QUERY, { first: 5 });
      const locations = result.data?.locations?.edges || [];
      const activeLocation = locations.find(edge => edge.node.isActive) || locations[0];
      if (activeLocation) {
        return activeLocation.node.id;
      }
    } catch (err) {
      logger.warn('Could not fetch locations; falling back to default mock location ID', { err });
    }

    return 'gid://shopify/Location/68712345678';
  }

  /**
   * Explicitly sets available inventory quantity for an inventory item at a location.
   * API Version 2024-10+ compatible.
   */
  async setQuantity({ inventoryItemId, locationId, quantity, reason = 'correction' }) {
    if (!inventoryItemId) {
      throw new Error('inventoryItemId is required to set inventory quantity');
    }
    const resolvedLoc = await this.resolveLocationId(locationId);

    const variables = {
      input: {
        reason,
        name: 'available',
        ignoreCompareQuantity: true,
        quantities: [
          {
            inventoryItemId,
            locationId: resolvedLoc,
            quantity: parseInt(quantity, 10)
          }
        ]
      }
    };

    logger.info('Executing inventorySetQuantities mutation', {
      inventoryItemId,
      locationId: resolvedLoc,
      quantity
    });

    const result = await shopifyClient.request(INVENTORY_SET_QUANTITIES_MUTATION, variables);

    const userErrors = result.data?.inventorySetQuantities?.userErrors || [];
    if (userErrors.length > 0) {
      const errorMsg = userErrors.map(e => `${e.field?.join('.')}: ${e.message}`).join(', ');
      throw new Error(`Inventory set failed: ${errorMsg}`);
    }

    return result.data?.inventorySetQuantities?.inventoryAdjustmentGroup;
  }

  /**
   * Adjusts inventory quantity by a delta (+/-)
   */
  async adjustQuantity({ inventoryItemId, locationId, delta, reason = 'correction' }) {
    if (!inventoryItemId) {
      throw new Error('inventoryItemId is required to adjust inventory');
    }
    const resolvedLoc = await this.resolveLocationId(locationId);

    const variables = {
      input: {
        reason,
        name: 'available',
        changes: [
          {
            inventoryItemId,
            locationId: resolvedLoc,
            delta: parseInt(delta, 10)
          }
        ]
      }
    };

    const result = await shopifyClient.request(INVENTORY_ADJUST_QUANTITIES_MUTATION, variables);

    const userErrors = result.data?.inventoryAdjustQuantities?.userErrors || [];
    if (userErrors.length > 0) {
      const errorMsg = userErrors.map(e => `${e.field?.join('.')}: ${e.message}`).join(', ');
      throw new Error(`Inventory adjust failed: ${errorMsg}`);
    }

    return result.data?.inventoryAdjustQuantities?.inventoryAdjustmentGroup;
  }
}

module.exports = new InventoryService();
