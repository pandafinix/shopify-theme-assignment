/**
 * Shopify Admin GraphQL Mutations (API Version: 2026-10)
 *
 * Key 2026-10 notes verified against official Shopify repositories:
 * 1. productCreate and productUpdate accept `product: ProductCreateInput!` / `ProductUpdateInput!`
 *    (replacing legacy `input: ProductInput!`).
 * 2. Inventory mutations (`inventoryActivate`, `inventorySetQuantities`, `inventoryAdjustQuantities`)
 *    require `@idempotent(key: $idempotencyKey)` since Shopify Admin API 2026-04+.
 */

const PRODUCT_CREATE_MUTATION = `#graphql
  mutation productCreate($product: ProductCreateInput!) {
    productCreate(product: $product) {
      product {
        id
        title
        handle
        descriptionHtml
        vendor
        productType
        status
        tags
        createdAt
        updatedAt
        variants(first: 25) {
          edges {
            node {
              id
              title
              price
              compareAtPrice
              sku
              inventoryItem {
                id
                tracked
              }
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_UPDATE_MUTATION = `#graphql
  mutation productUpdate($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product {
        id
        title
        handle
        descriptionHtml
        vendor
        productType
        status
        tags
        updatedAt
        variants(first: 25) {
          edges {
            node {
              id
              title
              price
              compareAtPrice
              sku
              inventoryItem {
                id
                tracked
              }
            }
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_VARIANTS_BULK_UPDATE_MUTATION = `#graphql
  mutation productVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
        title
        price
        compareAtPrice
        sku
        inventoryItem {
          id
          tracked
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_ITEM_UPDATE_MUTATION = `#graphql
  mutation inventoryItemUpdate($id: ID!, $input: InventoryItemInput!) {
    inventoryItemUpdate(id: $id, input: $input) {
      inventoryItem {
        id
        tracked
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_ACTIVATE_MUTATION = `#graphql
  mutation inventoryActivate(
    $inventoryItemId: ID!
    $locationId: ID!
    $available: Int
    $idempotencyKey: String!
  ) {
    inventoryActivate(
      inventoryItemId: $inventoryItemId
      locationId: $locationId
      available: $available
    ) @idempotent(key: $idempotencyKey) {
      inventoryLevel {
        id
        location {
          id
          name
        }
        quantities(names: ["available"]) {
          name
          quantity
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_SET_QUANTITIES_MUTATION = `#graphql
  mutation inventorySetQuantities(
    $input: InventorySetQuantitiesInput!
    $idempotencyKey: String!
  ) {
    inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
      inventoryAdjustmentGroup {
        id
        createdAt
        reason
        changes {
          name
          delta
          quantityAfterChange
          item {
            id
          }
          location {
            id
            name
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_ADJUST_QUANTITIES_MUTATION = `#graphql
  mutation inventoryAdjustQuantities(
    $input: InventoryAdjustQuantitiesInput!
    $idempotencyKey: String!
  ) {
    inventoryAdjustQuantities(input: $input) @idempotent(key: $idempotencyKey) {
      inventoryAdjustmentGroup {
        id
        createdAt
        reason
        changes {
          name
          delta
          quantityAfterChange
          item {
            id
          }
          location {
            id
            name
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_DELETE_MUTATION = `#graphql
  mutation productDelete($input: ProductDeleteInput!) {
    productDelete(input: $input) {
      deletedProductId
      userErrors {
        field
        message
      }
    }
  }
`;

module.exports = {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
  PRODUCT_DELETE_MUTATION,
  INVENTORY_ITEM_UPDATE_MUTATION,
  INVENTORY_ACTIVATE_MUTATION,
  INVENTORY_SET_QUANTITIES_MUTATION,
  INVENTORY_ADJUST_QUANTITIES_MUTATION
};
