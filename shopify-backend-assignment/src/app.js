const path = require('node:path');
const express = require('express');
const cors = require('cors');
const { loadConfig } = require('./config/env');
const { createLogger } = require('./utils/logger');
const { createDatabase } = require('./db/database');
const { createShopifyClient } = require('./services/shopifyClient');
const { createInventoryService } = require('./services/inventoryService');
const { createProductService } = require('./services/productService');
const { createWebhookService } = require('./services/webhookService');
const { createStoreService } = require('./services/storeService');
const { createActivityService } = require('./services/activityService');
const { createTenantAuthMiddleware } = require('./middleware/tenantAuth');
const { createProductRouter } = require('./routes/productRoutes');
const { createWebhookRouter } = require('./routes/webhookRoutes');
const { createMasterWebhookRouter } = require('./routes/masterWebhookRoutes');
const { createStoreRouter } = require('./routes/storeRoutes');
const { createActivityRouter } = require('./routes/activityRoutes');
const { createErrorHandler } = require('./middleware/errorHandler');

function createApp(options = {}) {
  const config = options.config || loadConfig(options.configOverrides);
  const logger = options.logger || createLogger(config.logLevel);
  const db = options.db || createDatabase(config.webhookDbPath);
  const shopifyClient =
    options.shopifyClient ||
    createShopifyClient({
      config,
      logger,
      fetchFn: options.fetchFn,
      sleepFn: options.sleepFn
    });
  const inventoryService =
    options.inventoryService || createInventoryService({ shopifyClient, logger });
  const productService =
    options.productService || createProductService({ shopifyClient, inventoryService });
  const webhookService = options.webhookService || createWebhookService({ db });
  const storeService = options.storeService || createStoreService({ db, config });
  const activityService = options.activityService || createActivityService({ db, logger });
  const tenantAuth = createTenantAuthMiddleware({ config, storeService });

  const app = express();
  app.disable('x-powered-by');
  app.use(cors());

  app.get('/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      timestampUtc: new Date().toISOString(),
      apiVersion: config.apiVersion,
      requiredScopes: config.requiredScopes,
      shopifyConfigured: config.isShopifyConfigured(),
      webhookSecretConfigured: Boolean(config.webhookSecret),
      masterEncryptionConfigured: Boolean(
        config.masterEncryptionKey && !config.masterEncryptionKey.includes('replace_with')
      ),
      masterAdminKeyConfigured: Boolean(config.masterAdminKey)
    });
  });

  app.get('/', (req, res) => {
    res.status(200).json({
      service: 'Shopify Product Management & Master Audit Logs API',
      apiVersion: config.apiVersion,
      requiredScopes: config.requiredScopes,
      endpoints: {
        health: 'GET /health',
        dashboard: 'GET /dashboard',
        listProducts: 'GET /api/products?first=10&status=ACTIVE',
        getProduct: 'GET /api/products/:id',
        createProduct: 'POST /api/products',
        updateProduct: 'PUT /api/products/:id',
        productsUpdateWebhook: 'POST /api/webhooks/products-update',
        webhookEvents: 'GET /api/webhooks/events',
        connectStore: 'POST /api/stores/connect',
        disconnectStore: 'POST /api/stores/:id/disconnect',
        listStores: 'GET /api/stores',
        multiStoreShopifyWebhook: 'POST /api/webhooks/shopify',
        deploymentWebhook: 'POST /api/webhooks/deployments',
        listActivities: 'GET /api/activities',
        activitySummary: 'GET /api/activities/summary',
        exportActivitiesCsv: 'GET /api/activities/export',
        getActivity: 'GET /api/activities/:id'
      }
    });
  });

  app.get('/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
  });

  // IMPORTANT MIDDLEWARE ORDER:
  // No global express.json() is mounted on `app`.
  // 1. All webhook routes receive untouched raw Buffer bytes via route-scoped express.raw()
  //    for constant-time HMAC-SHA256 verification before JSON parsing.
  app.use(
    '/api/webhooks',
    express.raw({ type: 'application/json', limit: '1mb' }),
    createWebhookRouter({ config, webhookService, logger }),
    createMasterWebhookRouter({ config, storeService, activityService, logger })
  );

  // 2. JSON API routes parse JSON strictly within their own route scopes.
  app.use(
    '/api/products',
    express.json({ limit: '1mb' }),
    createProductRouter({ productService })
  );
  app.use(
    '/api/stores',
    express.json({ limit: '1mb' }),
    createStoreRouter({ storeService, tenantAuth, logger })
  );
  app.use(
    '/api/activities',
    express.json({ limit: '1mb' }),
    createActivityRouter({ activityService, tenantAuth })
  );

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.originalUrl} not found`
      }
    });
  });

  app.use(createErrorHandler({ logger, nodeEnv: config.nodeEnv }));

  return {
    app,
    config,
    db,
    logger,
    shopifyClient,
    inventoryService,
    productService,
    webhookService,
    storeService,
    activityService
  };
}

module.exports = {
  createApp
};
