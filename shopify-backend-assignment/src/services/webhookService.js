const logger = require('../utils/logger');

class WebhookService {
  constructor() {
    // In-memory set for idempotency check with expiration
    this.processedWebhookIds = new Map();
    // Audit log of received webhook events
    this.recordedEvents = [];
    this.maxRecordedEvents = 1000;
  }

  /**
   * Checks if webhook delivery has already been processed (Idempotency)
   */
  isDuplicate(webhookId) {
    if (!webhookId) return false;
    const existing = this.processedWebhookIds.get(webhookId);
    if (!existing) return false;

    // Treat as duplicate if processed within 24 hours
    const ageMs = Date.now() - existing.timestamp;
    if (ageMs < 24 * 60 * 60 * 1000) {
      return true;
    }
    return false;
  }

  /**
   * Mark webhook as processed
   */
  markProcessed(webhookId, meta = {}) {
    if (webhookId) {
      this.processedWebhookIds.set(webhookId, {
        timestamp: Date.now(),
        ...meta
      });
    }

    // Clean up older records periodically
    if (this.processedWebhookIds.size > 5000) {
      const now = Date.now();
      for (const [id, data] of this.processedWebhookIds.entries()) {
        if (now - data.timestamp > 24 * 60 * 60 * 1000) {
          this.processedWebhookIds.delete(id);
        }
      }
    }
  }

  /**
   * Process and record a product update webhook event
   */
  async processProductUpdate(payload, headers) {
    const webhookId = headers['x-shopify-webhook-id'] || `auto-${Date.now()}-${Math.random()}`;
    const topic = headers['x-shopify-topic'] || 'products/update';
    const shopDomain = headers['x-shopify-shop-domain'] || 'unknown-shop';
    const triggeredAt = headers['x-shopify-triggered-at'] || new Date().toISOString();

    if (this.isDuplicate(webhookId)) {
      logger.warn(`Duplicate webhook delivery detected and safely ignored: ${webhookId}`);
      return {
        status: 'duplicate_ignored',
        webhookId,
        message: 'Delivery already processed'
      };
    }

    // Validate payload fields
    if (!payload || !payload.id) {
      throw new Error('Invalid webhook payload: Missing product id');
    }

    const eventRecord = {
      id: `evt_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      webhookId,
      topic,
      shopDomain,
      resourceType: 'Product',
      resourceId: payload.id,
      productTitle: payload.title,
      vendor: payload.vendor,
      status: payload.status,
      variantsCount: payload.variants?.length || 0,
      triggeredAt,
      receivedAt: new Date().toISOString(),
      processingStatus: 'SUCCESS'
    };

    this.recordedEvents.unshift(eventRecord);
    if (this.recordedEvents.length > this.maxRecordedEvents) {
      this.recordedEvents.pop();
    }

    this.markProcessed(webhookId, { resourceId: payload.id });

    logger.info(`Webhook event processed and recorded: ${eventRecord.id}`, {
      resourceId: payload.id,
      title: payload.title
    });

    return {
      status: 'processed',
      event: eventRecord
    };
  }

  getRecordedEvents(limit = 50) {
    return this.recordedEvents.slice(0, limit);
  }
}

module.exports = new WebhookService();
