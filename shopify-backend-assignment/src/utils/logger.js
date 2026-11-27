/**
 * Redacting logger to avoid exposing secrets, access tokens, or sensitive data.
 */

function redactSensitiveData(data) {
  if (typeof data !== 'object' || data === null) {
    if (typeof data === 'string') {
      return data.replace(/shpat_[a-zA-Z0-9_-]+/g, 'shpat_***REDACTED***')
                 .replace(/shpss_[a-zA-Z0-9_-]+/g, 'shpss_***REDACTED***');
    }
    return data;
  }

  const sanitized = Array.isArray(data) ? [] : {};
  for (const [key, value] of Object.entries(data)) {
    const lowerKey = key.toLowerCase();
    if (
      lowerKey.includes('token') ||
      lowerKey.includes('secret') ||
      lowerKey.includes('password') ||
      lowerKey.includes('authorization')
    ) {
      sanitized[key] = '***REDACTED***';
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = redactSensitiveData(value);
    } else if (typeof value === 'string') {
      sanitized[key] = value.replace(/shpat_[a-zA-Z0-9_-]+/g, 'shpat_***REDACTED***')
                            .replace(/shpss_[a-zA-Z0-9_-]+/g, 'shpss_***REDACTED***');
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

const logger = {
  info: (msg, meta) => {
    const timestamp = new Date().toISOString();
    if (meta) {
      console.log(`[${timestamp}] [INFO] ${msg}`, JSON.stringify(redactSensitiveData(meta)));
    } else {
      console.log(`[${timestamp}] [INFO] ${msg}`);
    }
  },
  warn: (msg, meta) => {
    const timestamp = new Date().toISOString();
    if (meta) {
      console.warn(`[${timestamp}] [WARN] ${msg}`, JSON.stringify(redactSensitiveData(meta)));
    } else {
      console.warn(`[${timestamp}] [WARN] ${msg}`);
    }
  },
  error: (msg, meta) => {
    const timestamp = new Date().toISOString();
    if (meta) {
      console.error(`[${timestamp}] [ERROR] ${msg}`, meta instanceof Error ? meta.stack : JSON.stringify(redactSensitiveData(meta)));
    } else {
      console.error(`[${timestamp}] [ERROR] ${msg}`);
    }
  }
};

module.exports = logger;
