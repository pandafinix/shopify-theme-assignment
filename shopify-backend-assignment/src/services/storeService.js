const crypto = require('node:crypto');
const { normalizeShopDomain } = require('../config/env');
const {
  encryptSecret,
  decryptSecret,
  generateApiKey,
  hashApiKey
} = require('../utils/crypto');
const { NotFoundError, ValidationError } = require('../utils/errors');

function mapStorePublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    storeName: row.store_name,
    shopDomain: row.shop_domain,
    installationStatus: row.installation_status,
    hasAccessToken: Boolean(row.encrypted_access_token),
    connectedAtUtc: row.connected_at_utc,
    disconnectedAtUtc: row.disconnected_at_utc || null
  };
}

function createStoreService({ db, config }) {
  function connectStore({ storeName, shopDomain, webhookSecret, accessToken }) {
    const normalizedDomain = normalizeShopDomain(shopDomain);
    if (!normalizedDomain || !normalizedDomain.includes('.')) {
      throw new ValidationError('Valid "shopDomain" is required (e.g. demo-store.myshopify.com)');
    }
    if (!storeName || typeof storeName !== 'string' || !storeName.trim()) {
      throw new ValidationError('Non-empty "storeName" is required');
    }
    if (!webhookSecret || typeof webhookSecret !== 'string' || !webhookSecret.trim()) {
      throw new ValidationError('Non-empty "webhookSecret" is required');
    }

    const encryptedWebhookSecret = encryptSecret(
      webhookSecret.trim(),
      config.masterEncryptionKey,
      config.nodeEnv
    );
    const encryptedAccessToken = accessToken
      ? encryptSecret(String(accessToken).trim(), config.masterEncryptionKey, config.nodeEnv)
      : null;

    const rawApiKey = generateApiKey('msk_');
    const apiKeyHash = hashApiKey(rawApiKey);
    const nowUtc = new Date().toISOString();

    const existing = db
      .prepare('SELECT id FROM stores WHERE shop_domain = ?')
      .get(normalizedDomain);

    let storeId;
    if (existing) {
      storeId = existing.id;
      db.prepare(`
        UPDATE stores
        SET store_name = ?,
            installation_status = 'active',
            encrypted_webhook_secret = ?,
            encrypted_access_token = COALESCE(?, encrypted_access_token),
            api_key_hash = ?,
            connected_at_utc = ?,
            disconnected_at_utc = NULL
        WHERE id = ?
      `).run(
        storeName.trim(),
        encryptedWebhookSecret,
        encryptedAccessToken,
        apiKeyHash,
        nowUtc,
        storeId
      );
    } else {
      storeId = `store_${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO stores (
          id,
          store_name,
          shop_domain,
          installation_status,
          encrypted_webhook_secret,
          encrypted_access_token,
          api_key_hash,
          connected_at_utc
        ) VALUES (?, ?, ?, 'active', ?, ?, ?, ?)
      `).run(
        storeId,
        storeName.trim(),
        normalizedDomain,
        encryptedWebhookSecret,
        encryptedAccessToken,
        apiKeyHash,
        nowUtc
      );
    }

    const saved = db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId);
    return {
      store: mapStorePublic(saved),
      storeApiKey: rawApiKey
    };
  }

  function disconnectStore(storeId) {
    const existing = db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId);
    if (!existing) {
      throw new NotFoundError(`Store ${storeId} not found`);
    }
    const nowUtc = new Date().toISOString();
    db.prepare(`
      UPDATE stores
      SET installation_status = 'disconnected',
          disconnected_at_utc = ?
      WHERE id = ?
    `).run(nowUtc, storeId);

    const updated = db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId);
    return mapStorePublic(updated);
  }

  function listStores(authScope) {
    if (authScope?.role === 'store') {
      const row = db.prepare('SELECT * FROM stores WHERE id = ?').get(authScope.storeId);
      return row ? [mapStorePublic(row)] : [];
    }
    const rows = db.prepare('SELECT * FROM stores ORDER BY connected_at_utc DESC').all();
    return rows.map(mapStorePublic);
  }

  function findActiveStoreByDomain(shopDomain) {
    const normalized = normalizeShopDomain(shopDomain);
    if (!normalized) return null;
    return (
      db
        .prepare("SELECT * FROM stores WHERE shop_domain = ? AND installation_status = 'active'")
        .get(normalized) || null
    );
  }

  function findActiveStoreByApiKey(rawKey) {
    if (!rawKey) return null;
    const keyHash = hashApiKey(String(rawKey).trim());
    return (
      db
        .prepare("SELECT * FROM stores WHERE api_key_hash = ? AND installation_status = 'active'")
        .get(keyHash) || null
    );
  }

  function getDecryptedWebhookSecret(storeRow) {
    if (!storeRow?.encrypted_webhook_secret) return null;
    return decryptSecret(
      storeRow.encrypted_webhook_secret,
      config.masterEncryptionKey,
      config.nodeEnv
    );
  }

  return {
    connectStore,
    disconnectStore,
    listStores,
    findActiveStoreByDomain,
    findActiveStoreByApiKey,
    getDecryptedWebhookSecret,
    mapStorePublic
  };
}

module.exports = {
  createStoreService,
  mapStorePublic
};
