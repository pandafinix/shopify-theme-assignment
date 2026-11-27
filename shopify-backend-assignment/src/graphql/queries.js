/**
 * Shopify Admin GraphQL Queries (API Version: 2026-10)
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
          handle
          description
          descriptionHtml
          status
          vendor
          productType
          tags
          totalInventory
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
      handle
      description
      descriptionHtml
      status
      vendor
      productType
      tags
      totalInventory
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
            inventoryQuantity
            inventoryItem {
              id
              tracked
              inventoryLevels(first: 10) {
                nodes {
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
              }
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
