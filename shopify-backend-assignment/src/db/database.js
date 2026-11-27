const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function createDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);

  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS webhook_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      webhook_id TEXT NOT NULL UNIQUE,
      topic TEXT NOT NULL,
      shop_domain TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_title TEXT,
      status TEXT,
      api_version TEXT,
      payload_json TEXT NOT NULL,
      event_timestamp_utc TEXT,
      received_at_utc TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_webhook_events_product_id
      ON webhook_events (product_id);

    CREATE INDEX IF NOT EXISTS idx_webhook_events_received_at
      ON webhook_events (received_at_utc DESC);
  `);

  return db;
}

module.exports = {
  createDatabase
};
