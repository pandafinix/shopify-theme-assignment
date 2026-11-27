const crypto = require('crypto');
const env = require('../config/env');
const logger = require('../utils/logger');

/**
 * Middleware to verify Shopify webhook HMAC signature using raw request body.
 * Constant-time comparison ensures timing attacks are mitigated.
 */
function verifyShopifyWebhook(req, res, next) {
  const hmacHeader = req.headers['x-shopify-hmac-sha256'];
  const topic = req.headers['x-shopify-topic'];
  const shopDomain = req.headers['x-shopify-shop-domain'];

  if (!hmacHeader) {
    logger.warn('Webhook rejected: Missing X-Shopify-Hmac-Sha256 header');
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Missing HMAC signature header'
    });
  }

  // Ensure rawBody is available (buffered via express.raw or verify callback)
  const rawBody = req.rawBody;
  if (!rawBody) {
    logger.error('Webhook error: Raw body not captured by middleware');
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Raw body required for HMAC verification was not found'
    });
  }

  const secret = env.SHOPIFY_WEBHOOK_SECRET;
  const hash = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64');

  try {
    const hashBuffer = Buffer.from(hash, 'utf8');
    const headerBuffer = Buffer.from(hmacHeader, 'utf8');

    if (hashBuffer.length !== headerBuffer.length || !crypto.timingSafeEqual(hashBuffer, headerBuffer)) {
      logger.warn('Webhook rejected: Invalid HMAC signature', {
        shopDomain,
        topic
      });
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid webhook HMAC signature'
      });
    }
  } catch (err) {
    logger.error('Error during HMAC comparison', { err: err.message });
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'HMAC validation comparison failed'
    });
  }

  logger.info(`Webhook HMAC verified successfully for topic: ${topic}`);
  next();
}

module.exports = verifyShopifyWebhook;
