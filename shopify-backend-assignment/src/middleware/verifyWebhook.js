const crypto = require('node:crypto');
const {
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError
} = require('../utils/errors');

function verifyWebhookMiddleware({ config }) {
  return function verifyShopifyWebhook(req, res, next) {
    if (!config.webhookSecret) {
      return next(
        new ServiceUnavailableError('SHOPIFY_WEBHOOK_SECRET is not configured for HMAC verification')
      );
    }

    if (!Buffer.isBuffer(req.body)) {
      return next(
        new Error(
          'Webhook route requires raw Buffer body from route-scoped express.raw(); global JSON parsing must not run before HMAC verification.'
        )
      );
    }

    const hmacHeader = req.get('X-Shopify-Hmac-Sha256');
    if (!hmacHeader) {
      return next(new UnauthorizedError('Missing X-Shopify-Hmac-Sha256 header'));
    }

    const computedDigest = crypto
      .createHmac('sha256', config.webhookSecret)
      .update(req.body)
      .digest();

    let providedDigest;
    try {
      providedDigest = Buffer.from(hmacHeader.trim(), 'base64');
    } catch {
      return next(new UnauthorizedError('Malformed X-Shopify-Hmac-Sha256 header'));
    }

    if (
      providedDigest.length !== computedDigest.length ||
      !crypto.timingSafeEqual(providedDigest, computedDigest)
    ) {
      return next(new UnauthorizedError('Invalid Shopify webhook HMAC signature'));
    }

    try {
      req.rawBody = req.body;
      req.webhookPayload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return next(new ValidationError('Webhook body must be valid UTF-8 JSON'));
    }

    return next();
  };
}

module.exports = {
  verifyWebhookMiddleware
};
