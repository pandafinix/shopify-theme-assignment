const express = require('express');
const verifyShopifyWebhook = require('../middleware/verifyWebhook');
const webhookService = require('../services/webhookService');
const logger = require('../utils/logger');

const router = express.Router();

/**
 * POST /api/webhooks/products-update
 * Receives Shopify product update webhooks, verifies HMAC signature,
 * provides idempotency/duplicate-event protection, and records the event.
 */
router.post('/products-update', verifyShopifyWebhook, async (req, res, next) => {
  try {
    const payload = req.body;
    const headers = req.headers;

    logger.info(`Received product update webhook from store: ${headers['x-shopify-shop-domain']}`);

    const result = await webhookService.processProductUpdate(payload, headers);

    // Shopify requires a 200 OK response within 5 seconds
    res.status(200).json({
      success: true,
      ...result
    });
  } catch (err) {
    logger.error('Failed to process webhook', err);
    // Still return 200/400 according to context to prevent Shopify from disabling webhooks
    next(err);
  }
});

/**
 * GET /api/webhooks/events
 * Read recorded webhook events (useful for verification and Part 3 audit pipeline)
 */
router.get('/events', (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 50;
  const events = webhookService.getRecordedEvents(limit);
  res.json({
    success: true,
    count: events.length,
    data: events
  });
});

module.exports = router;
