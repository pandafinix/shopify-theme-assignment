const crypto = require('node:crypto');
const { ServiceUnavailableError } = require('./errors');

const CIPHER_PREFIX = 'aes-256-gcm:v1';

function resolveEncryptionKey(masterKey, nodeEnv = 'development') {
  if (!masterKey || masterKey.includes('replace_with')) {
    if (nodeEnv === 'production') {
      throw new ServiceUnavailableError(
        'MASTER_ENCRYPTION_KEY is required in production to encrypt store credentials at rest.'
      );
    }
    // Deterministic dev-only fallback derived strictly for non-production local setup
    return crypto.createHash('sha256').update('dev-only-insecure-fallback-key').digest();
  }

  if (/^[0-9a-fA-F]{64}$/.test(masterKey)) {
    return Buffer.from(masterKey, 'hex');
  }
  return crypto.createHash('sha256').update(masterKey, 'utf8').digest();
}

function encryptSecret(plaintext, masterKey, nodeEnv = 'development') {
  if (!plaintext) return null;
  const key = resolveEncryptionKey(masterKey, nodeEnv);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${CIPHER_PREFIX}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(payload, masterKey, nodeEnv = 'development') {
  if (!payload) return null;
  const parts = String(payload).split(':');
  if (parts.length !== 5 || `${parts[0]}:${parts[1]}` !== CIPHER_PREFIX) {
    throw new Error('Unsupported encrypted secret format');
  }
  const key = resolveEncryptionKey(masterKey, nodeEnv);
  const iv = Buffer.from(parts[2], 'hex');
  const authTag = Buffer.from(parts[3], 'hex');
  const ciphertext = Buffer.from(parts[4], 'hex');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey), 'utf8').digest('hex');
}

function generateApiKey(prefix = 'msk_') {
  return `${prefix}${crypto.randomBytes(24).toString('hex')}`;
}

function timingSafeEqualUtf8(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyShopifyHmac(rawBuffer, secret, headerHmac) {
  if (!Buffer.isBuffer(rawBuffer) || !secret || !headerHmac) return false;
  const computed = crypto.createHmac('sha256', secret).update(rawBuffer).digest();
  let provided;
  try {
    provided = Buffer.from(String(headerHmac).trim(), 'base64');
  } catch {
    return false;
  }
  if (provided.length !== computed.length) return false;
  return crypto.timingSafeEqual(provided, computed);
}

function verifySha256HexSignature(rawBuffer, secret, headerSignature) {
  if (!Buffer.isBuffer(rawBuffer) || !secret || !headerSignature) return false;
  const normalized = String(headerSignature).trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(normalized)) return false;
  const computed = crypto.createHmac('sha256', secret).update(rawBuffer).digest();
  const provided = Buffer.from(normalized, 'hex');
  if (provided.length !== computed.length) return false;
  return crypto.timingSafeEqual(provided, computed);
}

module.exports = {
  CIPHER_PREFIX,
  resolveEncryptionKey,
  encryptSecret,
  decryptSecret,
  hashApiKey,
  generateApiKey,
  timingSafeEqualUtf8,
  verifyShopifyHmac,
  verifySha256HexSignature
};
