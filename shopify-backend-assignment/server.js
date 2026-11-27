const { createApp } = require('./src/app');

const { app, config, db, logger } = createApp();
const host = '0.0.0.0';

const server = app.listen(config.port, host, () => {
  logger.info('Shopify backend server started', {
    host,
    port: config.port,
    apiVersion: config.apiVersion,
    shopifyConfigured: config.isShopifyConfigured()
  });
});

function shutdown(signal) {
  logger.info(`Received ${signal}; shutting down gracefully`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // Ignore already-closed db
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
