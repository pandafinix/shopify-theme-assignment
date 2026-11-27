require('dotenv').config();

const env = {
  PORT: process.env.PORT || 4000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  SHOPIFY_SHOP_DOMAIN: process.env.SHOPIFY_SHOP_DOMAIN || 'example.myshopify.com',
  SHOPIFY_ADMIN_ACCESS_TOKEN: process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || '',
  SHOPIFY_API_VERSION: process.env.SHOPIFY_API_VERSION || '2025-01',
  SHOPIFY_WEBHOOK_SECRET: process.env.SHOPIFY_WEBHOOK_SECRET || 'test_webhook_secret_key_12345',
  SHOPIFY_LOCATION_ID: process.env.SHOPIFY_LOCATION_ID || '',
  isConfigured() {
    return Boolean(
      this.SHOPIFY_SHOP_DOMAIN &&
      this.SHOPIFY_ADMIN_ACCESS_TOKEN &&
      !this.SHOPIFY_ADMIN_ACCESS_TOKEN.startsWith('shpat_xxxx')
    );
  }
};

module.exports = env;
