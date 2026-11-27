const app = require('./src/app');
const env = require('./src/config/env');
const logger = require('./src/utils/logger');

const PORT = env.PORT || 4000;
const HOST = '0.0.0.0';

const server = app.listen(PORT, HOST, () => {
  logger.info(`Shopify Product Management Backend listening on http://${HOST}:${PORT}`);
  logger.info(`Environment: ${env.NODE_ENV}`);
  logger.info(`Target Shopify API Version: ${env.SHOPIFY_API_VERSION}`);
  if (env.isConfigured()) {
    logger.info(`Connected to store: ${env.SHOPIFY_SHOP_DOMAIN}`);
  } else {
    logger.info('Running in simulation/mock mode for development and testing');
  }
});

// Graceful shutdown handling
process.on('SIGTERM', () => {
  logger.info('SIGTERM received. Shutting down gracefully...');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  logger.info('SIGINT received. Shutting down gracefully...');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});
