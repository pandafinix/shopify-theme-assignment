/**
 * GraphQL Queries for Shopify Admin API
 * API Version: 2025-01 / 2024-10
 */

const GET_PRODUCTS_QUERY = `#graphql
  query getProducts($first: Int, $after: String, $last: Int, $before: String, $query: String) {
    products(first: $first, after: $after, last: $last, before: $before, query: $query) {
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      edges {
        cursor
        node {
          id
          title
          description
          status
          vendor
          productType
          tags
          createdAt
          updatedAt
          variants(first: 20) {
            edges {
              node {
                id
                title
                price
                compareAtPrice
                sku
                inventoryQuantity
                inventoryItem {
                  id
                  tracked
                }
              }
            }
          }
        }
      }
    }
  }
`;

const GET_PRODUCT_BY_ID_QUERY = `#graphql
  query getProductById($id: ID!) {
    product(id: $id) {
      id
      title
      description
      descriptionHtml
      status
      vendor
      productType
      tags
      createdAt
      updatedAt
      variants(first: 20) {
        edges {
          node {
            id
            title
            price
            compareAtPrice
            sku
            inventoryQuantity
            inventoryItem {
              id
              tracked
            }
          }
        }
      }
    }
  }
`;

const GET_LOCATIONS_QUERY = `#graphql
  query getLocations($first: Int = 10) {
    locations(first: $first) {
      edges {
        node {
          id
          name
          isActive
          shipsInventory
        }
      }
    }
  }
`;

module.exports = {
  GET_PRODUCTS_QUERY,
  GET_PRODUCT_BY_ID_QUERY,
  GET_LOCATIONS_QUERY
};
