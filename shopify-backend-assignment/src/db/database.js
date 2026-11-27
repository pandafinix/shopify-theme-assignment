const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const MIGRATIONS = [
  {
    version: 1,
    name: 'part2_webhook_events',
    sql: `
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
    `
  },
  {
    version: 2,
    name: 'part3_master_logs_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS stores (
        id TEXT PRIMARY KEY,
        store_name TEXT NOT NULL,
        shop_domain TEXT NOT NULL UNIQUE,
        installation_status TEXT NOT NULL DEFAULT 'active',
        encrypted_webhook_secret TEXT NOT NULL,
        encrypted_access_token TEXT,
        api_key_hash TEXT NOT NULL UNIQUE,
        connected_at_utc TEXT NOT NULL,
        disconnected_at_utc TEXT
      );

      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY,
        store_id TEXT NOT NULL REFERENCES stores(id),
        source_event_id TEXT NOT NULL,
        category TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        resource_name TEXT,
        action TEXT NOT NULL,
        description TEXT NOT NULL,
        actor_id TEXT,
        actor_name TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        attribution_status TEXT NOT NULL,
        source_surface TEXT NOT NULL,
        changed_fields_json TEXT,
        previous_values_json TEXT,
        updated_values_json TEXT,
        diff_status TEXT NOT NULL,
        event_timestamp_utc TEXT NOT NULL,
        received_at_utc TEXT NOT NULL,
        ingestion_delay_ms INTEGER NOT NULL DEFAULT 0,
        is_out_of_order INTEGER NOT NULL DEFAULT 0,
        UNIQUE(store_id, source_event_id)
      );

      CREATE INDEX IF NOT EXISTS idx_activities_store_time
        ON activities (store_id, event_timestamp_utc DESC);

      CREATE INDEX IF NOT EXISTS idx_activities_category_action
        ON activities (category, action);

      CREATE INDEX IF NOT EXISTS idx_activities_actor_type
        ON activities (actor_type);

      CREATE TABLE IF NOT EXISTS resource_snapshots (
        store_id TEXT NOT NULL REFERENCES stores(id),
        resource_type TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        event_timestamp_utc TEXT NOT NULL,
        updated_at_utc TEXT NOT NULL,
        PRIMARY KEY (store_id, resource_type, resource_id)
      );

      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        store_id TEXT,
        shop_domain TEXT,
        topic TEXT NOT NULL,
        delivery_id TEXT NOT NULL,
        received_at_utc TEXT NOT NULL,
        processing_status TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        error_summary TEXT,
        raw_payload_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_deliveries_status
        ON webhook_deliveries (processing_status, received_at_utc DESC);
    `
  }
];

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
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at_utc TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set(appliedRows.map((r) => r.version));

  const insertMigration = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at_utc) VALUES (?, ?, ?)'
  );

  for (const migration of MIGRATIONS) {
    if (!applied.has(migration.version)) {
      db.exec(migration.sql);
      insertMigration.run(migration.version, migration.name, new Date().toISOString());
    }
  }

  return db;
}

module.exports = {
  createDatabase,
  MIGRATIONS
};
