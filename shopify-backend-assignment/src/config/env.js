const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function normalizeShopDomain(domain) {
  if (!domain) return '';
  return String(domain)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

function loadConfig(overrides = {}) {
  const shopDomain = normalizeShopDomain(
    overrides.shopDomain !== undefined ? overrides.shopDomain : process.env.SHOPIFY_SHOP_DOMAIN
  );
  const adminAccessToken = (
    overrides.adminAccessToken !== undefined
      ? overrides.adminAccessToken
      : process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || ''
  ).trim();
  const webhookSecret = (
    overrides.webhookSecret !== undefined
      ? overrides.webhookSecret
      : process.env.SHOPIFY_WEBHOOK_SECRET || ''
  ).trim();
  const apiVersion = (
    overrides.apiVersion !== undefined
      ? overrides.apiVersion
      : process.env.SHOPIFY_API_VERSION || '2026-10'
  ).trim();
  const webhookDbPath =
    overrides.webhookDbPath !== undefined
      ? overrides.webhookDbPath
      : process.env.WEBHOOK_DB_PATH || path.resolve(__dirname, '../../data/backend.sqlite');

  const masterEncryptionKey = (
    overrides.masterEncryptionKey !== undefined
      ? overrides.masterEncryptionKey
      : process.env.MASTER_ENCRYPTION_KEY || ''
  ).trim();

  const masterAdminKey = (
    overrides.masterAdminKey !== undefined
      ? overrides.masterAdminKey
      : process.env.MASTER_ADMIN_KEY || ''
  ).trim();

  const deploymentWebhookSecret = (
    overrides.deploymentWebhookSecret !== undefined
      ? overrides.deploymentWebhookSecret
      : process.env.DEPLOYMENT_WEBHOOK_SECRET || ''
  ).trim();

  return {
    port: Number(overrides.port ?? process.env.PORT) || 4000,
    nodeEnv: overrides.nodeEnv || process.env.NODE_ENV || 'development',
    logLevel: overrides.logLevel || process.env.LOG_LEVEL || 'info',
    shopDomain,
    adminAccessToken,
    webhookSecret,
    apiVersion,
    webhookDbPath,
    masterEncryptionKey,
    masterAdminKey,
    deploymentWebhookSecret,
    requiredScopes: [
      'read_products',
      'write_products',
      'read_inventory',
      'write_inventory',
      'read_locations'
    ],
    isShopifyConfigured() {
      return Boolean(
        this.shopDomain &&
          this.adminAccessToken &&
          !this.shopDomain.includes('your-dev-store') &&
          !this.adminAccessToken.includes('replace_with')
      );
    }
  };
}

module.exports = {
  loadConfig,
  normalizeShopDomain
};
