const env = require('../config/env');
const logger = require('../utils/logger');

class ShopifyClient {
  constructor() {
    this.shopDomain = env.SHOPIFY_SHOP_DOMAIN;
    this.accessToken = env.SHOPIFY_ADMIN_ACCESS_TOKEN;
    this.apiVersion = env.SHOPIFY_API_VERSION;
    this.endpoint = `https://${this.shopDomain}/admin/api/${this.apiVersion}/graphql.json`;
    this.maxRetries = 3;
    this.initialBackoffMs = 500;
  }

  /**
   * Executes a GraphQL query or mutation with rate limit handling & exponential backoff.
   */
  async request(query, variables = {}, attempt = 1) {
    if (!env.isConfigured()) {
      logger.warn('Shopify credentials not fully configured; executing in mock/simulation mode.');
      return this.mockResponse(query, variables);
    }

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': this.accessToken,
          'Accept': 'application/json'
        },
        body: JSON.stringify({ query, variables })
      });

      // Handle HTTP 429 Too Many Requests
      if (response.status === 429) {
        if (attempt <= this.maxRetries) {
          const retryAfter = parseFloat(response.headers.get('Retry-After') || '1') * 1000;
          const waitTime = Math.max(retryAfter, this.initialBackoffMs * Math.pow(2, attempt - 1));
          logger.warn(`Shopify API 429 Throttled. Retrying attempt ${attempt}/${this.maxRetries} after ${waitTime}ms...`);
          await new Promise((resolve) => setTimeout(resolve, waitTime));
          return this.request(query, variables, attempt + 1);
        }
        throw new Error('Shopify API rate limit exceeded after maximum retries');
      }

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Shopify API error HTTP ${response.status}: ${errorText}`);
      }

      const result = await response.json();

      // Check GraphQL throttle error in response body
      if (result.errors && result.errors.some(e => e.extensions && e.extensions.code === 'THROTTLED')) {
        if (attempt <= this.maxRetries) {
          const waitTime = this.initialBackoffMs * Math.pow(2, attempt);
          logger.warn(`GraphQL THROTTLED. Backing off ${waitTime}ms (attempt ${attempt}/${this.maxRetries})...`);
          await new Promise((resolve) => setTimeout(resolve, waitTime));
          return this.request(query, variables, attempt + 1);
        }
      }

      return result;
    } catch (err) {
      if (attempt <= this.maxRetries && (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT')) {
        const waitTime = this.initialBackoffMs * Math.pow(2, attempt);
        logger.warn(`Network error ${err.code}. Retrying in ${waitTime}ms...`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        return this.request(query, variables, attempt + 1);
      }
      throw err;
    }
  }

  /**
   * Provides realistic mock responses for testing and sandboxed environments
   */
  mockResponse(query, variables) {
    if (query.includes('query getProducts')) {
      return {
        data: {
          products: {
            pageInfo: {
              hasNextPage: false,
              hasPreviousPage: false,
              startCursor: 'eyJsYXN0X2lkIjo4MDAxLCJsYXN0X3ZhbHVlIjoiODAwMSJ9',
              endCursor: 'eyJsYXN0X2lkIjo4MDAyLCJsYXN0X3ZhbHVlIjoiODAwMiJ9'
            },
            edges: [
              {
                cursor: 'eyJsYXN0X2lkIjo4MDAxLCJsYXN0X3ZhbHVlIjoiODAwMSJ9',
                node: {
                  id: 'gid://shopify/Product/8001001',
                  title: 'Artisan Wool Weekender Duffel',
                  description: 'Premium handcrafted duffel made from recycled wool and full-grain leather.',
                  status: 'ACTIVE',
                  vendor: 'Atelier Craft',
                  productType: 'Luggage',
                  tags: ['travel', 'duffel', 'wool', 'sustainable'],
                  createdAt: '2026-05-10T08:00:00Z',
                  updatedAt: '2026-11-20T12:00:00Z',
                  variants: {
                    edges: [
                      {
                        node: {
                          id: 'gid://shopify/ProductVariant/9001001',
                          title: 'Charcoal Grey',
                          price: '220.00',
                          compareAtPrice: '260.00',
                          sku: 'AT-DUF-GRY',
                          inventoryQuantity: 35,
                          inventoryItem: {
                            id: 'gid://shopify/InventoryItem/7001001',
                            tracked: true
                          }
                        }
                      }
                    ]
                  }
                }
              },
              {
                cursor: 'eyJsYXN0X2lkIjo4MDAyLCJsYXN0X3ZhbHVlIjoiODAwMiJ9',
                node: {
                  id: 'gid://shopify/Product/8001002',
                  title: 'Merino Wool Fisherman Beanie',
                  description: 'Ultra-warm ribbed beanie knit with breathable merino wool.',
                  status: 'ACTIVE',
                  vendor: 'Nordic Knits',
                  productType: 'Accessories',
                  tags: ['winter', 'accessories', 'beanie'],
                  createdAt: '2026-06-12T09:30:00Z',
                  updatedAt: '2026-11-22T14:15:00Z',
                  variants: {
                    edges: [
                      {
                        node: {
                          id: 'gid://shopify/ProductVariant/9001002',
                          title: 'Navy Blue',
                          price: '48.00',
                          compareAtPrice: null,
                          sku: 'NK-BN-NVY',
                          inventoryQuantity: 80,
                          inventoryItem: {
                            id: 'gid://shopify/InventoryItem/7001002',
                            tracked: true
                          }
                        }
                      }
                    ]
                  }
                }
              }
            ]
          }
        }
      };
    }

    if (query.includes('mutation productCreate')) {
      const input = variables.input || {};
      return {
        data: {
          productCreate: {
            product: {
              id: 'gid://shopify/Product/' + Math.floor(Math.random() * 9000000 + 1000000),
              title: input.title || 'New Product',
              descriptionHtml: input.descriptionHtml || '',
              vendor: input.vendor || 'Default Vendor',
              productType: input.productType || 'General',
              status: input.status || 'ACTIVE',
              tags: input.tags || [],
              variants: {
                edges: [
                  {
                    node: {
                      id: 'gid://shopify/ProductVariant/9990001',
                      title: 'Default Title',
                      price: '99.00',
                      sku: 'SKU-NEW-01',
                      inventoryItem: {
                        id: 'gid://shopify/InventoryItem/8880001'
                      }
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

    if (query.includes('mutation productUpdate')) {
      const input = variables.input || {};
      return {
        data: {
          productUpdate: {
            product: {
              id: input.id,
              title: input.title || 'Updated Title',
              descriptionHtml: input.descriptionHtml || '',
              vendor: input.vendor || 'Updated Vendor',
              productType: input.productType || 'Updated Type',
              status: input.status || 'ACTIVE',
              tags: input.tags || [],
              updatedAt: new Date().toISOString(),
              variants: {
                edges: []
              }
            },
            userErrors: []
          }
        }
      };
    }

    if (query.includes('mutation inventorySetQuantities')) {
      const input = variables.input || {};
      const changes = (input.quantities || []).map(q => ({
        name: 'available',
        delta: 0,
        quantityAfterChange: q.quantity,
        item: { id: q.inventoryItemId, sku: 'SKU-MOCK' },
        location: { id: q.locationId, name: 'Primary Warehouse' }
      }));
      return {
        data: {
          inventorySetQuantities: {
            inventoryAdjustmentGroup: {
              id: 'gid://shopify/InventoryAdjustmentGroup/999111',
              reason: input.reason || 'correction',
              changes
            },
            userErrors: []
          }
        }
      };
    }

    if (query.includes('mutation inventoryAdjustQuantities')) {
      const input = variables.input || {};
      const changes = (input.changes || []).map(c => ({
        name: 'available',
        delta: c.delta,
        quantityAfterChange: 50 + c.delta,
        item: { id: c.inventoryItemId },
        location: { id: c.locationId }
      }));
      return {
        data: {
          inventoryAdjustQuantities: {
            inventoryAdjustmentGroup: {
              id: 'gid://shopify/InventoryAdjustmentGroup/999222',
              reason: input.reason || 'correction',
              changes
            },
            userErrors: []
          }
        }
      };
    }

    if (query.includes('query getLocations')) {
      return {
        data: {
          locations: {
            edges: [
              {
                node: {
                  id: 'gid://shopify/Location/68712345678',
                  name: 'Primary Warehouse',
                  isActive: true,
                  shipsInventory: true
                }
              }
            ]
          }
        }
      };
    }

    return { data: {} };
  }
}

module.exports = new ShopifyClient();
