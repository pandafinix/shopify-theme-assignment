const express = require('express');

function createStoreRouter({ storeService, tenantAuth, logger }) {
  const router = express.Router();

  router.post('/connect', tenantAuth.requireMasterAdmin, (req, res, next) => {
    try {
      const { storeName, shopDomain, webhookSecret, accessToken } = req.body || {};
      const result = storeService.connectStore({
        storeName,
        shopDomain,
        webhookSecret,
        accessToken
      });

      logger.info('Connected Shopify store to Master Logs', {
        storeId: result.store.id,
        shopDomain: result.store.shopDomain
      });

      res.status(201).json({
        data: result.store,
        credentials: {
          storeApiKey: result.storeApiKey,
          note: 'Store this X-Store-Key securely now; only its SHA-256 hash is retained.'
        }
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/disconnect', tenantAuth.requireMasterAdmin, (req, res, next) => {
    try {
      const updated = storeService.disconnectStore(req.params.id);
      res.status(200).json({ data: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/', tenantAuth.requireTenantOrAdmin, (req, res, next) => {
    try {
      const stores = storeService.listStores(req.auth);
      res.status(200).json({ count: stores.length, data: stores });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createStoreRouter
};
