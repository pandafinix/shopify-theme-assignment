const express = require('express');
const cors = require('cors');
const { loadConfig } = require('./config/env');
const { createLogger } = require('./utils/logger');
const { createDatabase } = require('./db/database');
const { createShopifyClient } = require('./services/shopifyClient');
const { createInventoryService } = require('./services/inventoryService');
const { createProductService } = require('./services/productService');
const { createWebhookService } = require('./services/webhookService');
const { createProductRouter } = require('./routes/productRoutes');
const { createWebhookRouter } = require('./routes/webhookRoutes');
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
      webhookSecretConfigured: Boolean(config.webhookSecret)
    });
  });

  app.get('/', (req, res) => {
    res.status(200).json({
      service: 'Shopify Product Management & Webhook API',
      apiVersion: config.apiVersion,
      requiredScopes: config.requiredScopes,
      endpoints: {
        health: 'GET /health',
        listProducts: 'GET /api/products?first=10&status=ACTIVE',
        getProduct: 'GET /api/products/:id',
        createProduct: 'POST /api/products',
        updateProduct: 'PUT /api/products/:id',
        productsUpdateWebhook: 'POST /api/webhooks/products-update',
        webhookEvents: 'GET /api/webhooks/events'
      }
    });
  });

  // IMPORTANT MIDDLEWARE ORDER:
  // No global express.json() is mounted on `app`.
  // 1. Webhook routes receive exact raw bytes via route-scoped express.raw() for HMAC-SHA256 verification.
  app.use(
    '/api/webhooks',
    express.raw({ type: 'application/json', limit: '1mb' }),
    createWebhookRouter({ config, webhookService, logger })
  );

  // 2. Product API routes parse JSON strictly within their own route scope.
  app.use(
    '/api/products',
    express.json({ limit: '1mb' }),
    createProductRouter({ productService })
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
    webhookService
  };
}

module.exports = {
  createApp
};
