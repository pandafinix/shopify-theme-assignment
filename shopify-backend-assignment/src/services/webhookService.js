const crypto = require('node:crypto');

function createWebhookService({ db }) {
  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO webhook_events (
      webhook_id,
      topic,
      shop_domain,
      product_id,
      product_title,
      status,
      api_version,
      payload_json,
      event_timestamp_utc,
      received_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const selectByWebhookIdStmt = db.prepare(`
    SELECT
      id,
      webhook_id AS webhookId,
      topic,
      shop_domain AS shopDomain,
      product_id AS productId,
      product_title AS productTitle,
      status,
      api_version AS apiVersion,
      event_timestamp_utc AS eventTimestampUtc,
      received_at_utc AS receivedAtUtc
    FROM webhook_events
    WHERE webhook_id = ?
  `);

  function recordProductUpdate({ webhookId, topic, shopDomain, apiVersion, payload, rawBuffer }) {
    const resolvedWebhookId =
      (webhookId && String(webhookId).trim()) ||
      `sha256-${crypto.createHash('sha256').update(rawBuffer).digest('hex')}`;

    const productId = String(payload.admin_graphql_api_id || payload.id);
    const productTitle = payload.title ? String(payload.title) : null;
    const status = payload.status ? String(payload.status) : null;
    const eventTimestampUtc = payload.updated_at ? new Date(payload.updated_at).toISOString() : null;
    const receivedAtUtc = new Date().toISOString();

    const result = insertStmt.run(
      resolvedWebhookId,
      topic || 'products/update',
      shopDomain || 'unknown',
      productId,
      productTitle,
      status,
      apiVersion || null,
      JSON.stringify(payload),
      eventTimestampUtc,
      receivedAtUtc
    );

    const event = selectByWebhookIdStmt.get(resolvedWebhookId);
    return {
      duplicate: result.changes === 0,
      event
    };
  }

  function listEvents({ limit = 50, productId } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    if (productId) {
      const stmt = db.prepare(`
        SELECT
          id,
          webhook_id AS webhookId,
          topic,
          shop_domain AS shopDomain,
          product_id AS productId,
          product_title AS productTitle,
          status,
          api_version AS apiVersion,
          event_timestamp_utc AS eventTimestampUtc,
          received_at_utc AS receivedAtUtc
        FROM webhook_events
        WHERE product_id = ?
        ORDER BY id DESC
        LIMIT ?
      `);
      return stmt.all(String(productId), safeLimit);
    }

    const stmt = db.prepare(`
      SELECT
        id,
        webhook_id AS webhookId,
        topic,
        shop_domain AS shopDomain,
        product_id AS productId,
        product_title AS productTitle,
        status,
        api_version AS apiVersion,
        event_timestamp_utc AS eventTimestampUtc,
        received_at_utc AS receivedAtUtc
      FROM webhook_events
      ORDER BY id DESC
      LIMIT ?
    `);
    return stmt.all(safeLimit);
  }

  return {
    recordProductUpdate,
    listEvents
  };
}

module.exports = {
  createWebhookService
};
