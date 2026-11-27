const express = require('express');
const { verifyWebhookMiddleware } = require('../middleware/verifyWebhook');
const { validateWebhookProductPayload } = require('../middleware/requestValidator');

function createWebhookRouter({ config, webhookService, logger }) {
  const router = express.Router();
  const verifyHmac = verifyWebhookMiddleware({ config });

  router.post(
    '/products-update',
    verifyHmac,
    validateWebhookProductPayload,
    (req, res, next) => {
      try {
        const result = webhookService.recordProductUpdate({
          webhookId: req.get('X-Shopify-Webhook-Id'),
          topic: req.get('X-Shopify-Topic') || 'products/update',
          shopDomain: req.get('X-Shopify-Shop-Domain') || config.shopDomain || 'unknown',
          apiVersion: req.get('X-Shopify-API-Version') || config.apiVersion,
          payload: req.webhookPayload,
          rawBuffer: req.rawBody
        });

        logger.info('Processed products/update webhook', {
          webhookId: result.event.webhookId,
          productId: result.event.productId,
          duplicate: result.duplicate
        });

        res.status(200).json({
          received: true,
          duplicate: result.duplicate,
          event: result.event
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/events', (req, res, next) => {
    try {
      const events = webhookService.listEvents({
        limit: req.query.limit,
        productId: req.query.productId
      });
      res.status(200).json({
        count: events.length,
        data: events
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createWebhookRouter
};
