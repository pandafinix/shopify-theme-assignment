const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|hmac|signature|key|email|phone|address)/i;

function sanitizeValue(value, key = '', seen = new WeakSet()) {
  if (key && SENSITIVE_KEY_PATTERN.test(key)) {
    return '[REDACTED]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, '', seen));
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = sanitizeValue(v, k, seen);
  }
  return out;
}

function createLogger(level = process.env.LOG_LEVEL || 'info') {
  const levels = { error: 0, warn: 1, info: 2, debug: 3 };
  const threshold = levels[level] ?? levels.info;

  const write = (lvl, message, meta) => {
    if ((levels[lvl] ?? 2) > threshold) return;
    const entry = {
      ts: new Date().toISOString(),
      level: lvl,
      message
    };
    if (meta !== undefined) {
      entry.meta = sanitizeValue(meta);
    }
    const stream = lvl === 'error' ? process.stderr : process.stdout;
    stream.write(`${JSON.stringify(entry)}\n`);
  };

  return {
    error: (msg, meta) => write('error', msg, meta),
    warn: (msg, meta) => write('warn', msg, meta),
    info: (msg, meta) => write('info', msg, meta),
    debug: (msg, meta) => write('debug', msg, meta),
    sanitizeValue
  };
}

module.exports = {
  createLogger,
  sanitizeValue
};
