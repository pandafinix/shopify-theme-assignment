const express = require('express');
const { verifyShopifyHmac, verifySha256HexSignature } = require('../utils/crypto');
const {
  NotFoundError,
  UnauthorizedError,
  ValidationError
} = require('../utils/errors');

function createMasterWebhookRouter({ config, storeService, activityService, logger }) {
  const router = express.Router();

  router.post('/shopify', (req, res, next) => {
    if (!Buffer.isBuffer(req.body)) {
      return next(
        new Error('Multi-store webhook endpoint requires raw Buffer from route-scoped express.raw()')
      );
    }

    const shopDomain = req.get('X-Shopify-Shop-Domain');
    const topic = req.get('X-Shopify-Topic');
    const hmacHeader = req.get('X-Shopify-Hmac-Sha256');
    const deliveryId = req.get('X-Shopify-Webhook-Id');

    if (!shopDomain) {
      return next(new ValidationError('Missing X-Shopify-Shop-Domain header'));
    }

    const store = storeService.findActiveStoreByDomain(shopDomain);
    if (!store) {
      activityService.recordDelivery({
        shopDomain,
        topic: topic || 'unknown',
        deliveryId: deliveryId || 'unknown',
        status: 'dead_letter',
        errorSummary: 'Unregistered or disconnected store domain'
      });
      return next(new NotFoundError(`No active connected store found for domain "${shopDomain}"`));
    }

    const secret = storeService.getDecryptedWebhookSecret(store);
    if (!verifyShopifyHmac(req.body, secret, hmacHeader)) {
      activityService.recordDelivery({
        storeId: store.id,
        shopDomain: store.shop_domain,
        topic: topic || 'unknown',
        deliveryId: deliveryId || 'unknown',
        status: 'dead_letter',
        errorSummary: 'Invalid HMAC signature'
      });
      return next(new UnauthorizedError('Invalid Shopify webhook HMAC signature for store'));
    }

    let payload;
    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return next(new ValidationError('Webhook body must be valid UTF-8 JSON'));
    }

    try {
      const result = activityService.ingestShopifyWebhook({
        store,
        topic,
        deliveryId,
        payload,
        rawBuffer: req.body
      });

      return res.status(200).json({
        received: true,
        duplicate: result.duplicate,
        activity: result.activity
      });
    } catch (err) {
      activityService.recordDelivery({
        storeId: store.id,
        shopDomain: store.shop_domain,
        topic: topic || 'unknown',
        deliveryId: deliveryId || 'unknown',
        status: 'dead_letter',
        errorSummary: err.message,
        rawPayload: payload
      });
      logger.warn('Shopify webhook moved to dead_letter delivery log', {
        storeId: store.id,
        topic,
        reason: err.message
      });
      return next(err);
    }
  });

  router.post('/deployments', (req, res, next) => {
    if (!Buffer.isBuffer(req.body)) {
      return next(
        new Error('Deployment webhook endpoint requires raw Buffer from route-scoped express.raw()')
      );
    }

    const signature = req.get('X-Hub-Signature-256');
    const shopDomain = req.get('X-Shopify-Shop-Domain');
    const deliveryId = req.get('X-GitHub-Delivery') || req.get('X-Deployment-Delivery-Id');

    let payload;
    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return next(new ValidationError('Deployment payload must be valid UTF-8 JSON'));
    }

    const targetDomain = shopDomain || payload.shopDomain;
    if (!targetDomain) {
      return next(new ValidationError('Target shopDomain is required in header or payload'));
    }

    const store = storeService.findActiveStoreByDomain(targetDomain);
    if (!store) {
      return next(new NotFoundError(`No active connected store found for domain "${targetDomain}"`));
    }

    const secret = config.deploymentWebhookSecret || storeService.getDecryptedWebhookSecret(store);
    if (!verifySha256HexSignature(req.body, secret, signature)) {
      return next(new UnauthorizedError('Invalid deployment webhook signature'));
    }

    try {
      const result = activityService.ingestDeploymentWebhook({
        store,
        deliveryId,
        payload,
        rawBuffer: req.body
      });

      return res.status(200).json({
        received: true,
        duplicate: result.duplicate,
        activity: result.activity
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createMasterWebhookRouter
};
