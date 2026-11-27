const express = require('express');
const cors = require('cors');
const productRoutes = require('./routes/productRoutes');
const webhookRoutes = require('./routes/webhookRoutes');
const errorHandler = require('./middleware/errorHandler');
const env = require('./config/env');

const app = express();

// Cross-Origin Resource Sharing
app.use(cors());

// Body parser with rawBody preservation for Shopify HMAC verification
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

app.use(express.urlencoded({ extended: true }));

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    apiVersion: env.SHOPIFY_API_VERSION,
    storeConfigured: env.isConfigured()
  });
});

// API Documentation / Home endpoint
app.get('/', (req, res) => {
  res.json({
    service: 'Shopify Product Management API',
    assignment: 'Part 2 - Backend & Shopify APIs',
    version: '1.0.0',
    apiVersion: env.SHOPIFY_API_VERSION,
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

// Mount Routes
app.use('/api/products', productRoutes);
app.use('/api/webhooks', webhookRoutes);

// Central error handler
app.use(errorHandler);

module.exports = app;
