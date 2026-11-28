# Architecture, Coverage Matrix & Walkthrough Defense (Parts 2 & 3)

> **API Version:** Shopify Admin GraphQL API `2026-10` (`ApiVersion.October26`, verified against `Shopify/shopify-app-js`).  
> **Time Standard:** Stored in **UTC** (`ISO-8601`), displayed in **`Asia/Kolkata` (IST)**.  
> **Live Smoke-Test Status:** All steps `3a–3f` **PASSED** against real dev store `kuswv1-w1.myshopify.com` via `cloudflared` quick tunnel -> `http://localhost:4000` (with Arena sandbox preview available as an alternate single-host setup).

---

## 1. High-Level System Architecture (Mermaid)

```mermaid
flowchart TB
  subgraph Sources["Event & API Sources"]
    S1["Shopify Store A<br/>(products/*, collections/*, discounts/*, themes/*)"]
    S2["Shopify Store B..N<br/>(Independent Webhooks)"]
    CI["GitHub Actions / CI-CD<br/>(Theme Code Deployments)"]
    CLIENT["Backend REST Consumers<br/>(Part 2 Product & Inventory API)"]
  end

  subgraph Edge["Express Ingestion & Security Layer (src/app.js)"]
    RAW["Route-Scoped express.raw()<br/>/api/webhooks/* (Preserves Exact Bytes)"]
    JSON["Route-Scoped express.json()<br/>/api/products, /api/stores, /api/activities"]
    HMAC["HMAC & Tenant Secret Verifier<br/>1. Lookup store by X-Shopify-Shop-Domain<br/>2. Decrypt AES-256-GCM secret<br/>3. crypto.timingSafeEqual SHA-256"]
    AUTH["Tenant Auth Middleware (tenantAuth.js)<br/>X-Master-Admin-Key or X-Store-Key (SHA-256)"]
  end

  subgraph Core["Processing, Normalization & GraphQL Services"]
    NORM["Activity Normalizer<br/>Category/Action + Honest Attribution<br/>('Unknown / not supplied by event source')"]
    DIFF["Idempotency & Diff Engine<br/>UNIQUE(store_id, source_event_id)<br/>Out-of-order guard + Snapshot diff"]
    GQL["ShopifyClient (2026-10)<br/>getToken() 24h client_credentials refresh<br/>429/THROTTLED backoff + @idempotent inventory"]
  end

  subgraph Data["SQLite Storage (node:sqlite WAL + schema_migrations)"]
    DB_STORES[("stores<br/>AES-256-GCM secrets<br/>SHA-256 api_key_hash")]
    DB_ACT[("activities<br/>UTC + IST, diff JSON<br/>actor attribution, is_out_of_order")]
    DB_SNAP[("resource_snapshots<br/>Timestamp-safe latest state")]
    DB_DLQ[("webhook_deliveries<br/>processed | duplicate | dead_letter")]
  end

  subgraph UI["Master Logs Presentation"]
    DASH["GET /dashboard<br/>Filters, IST timestamps, Diff Drawer, CSV"]
  end

  S1 & S2 -->|"X-Shopify-Hmac-Sha256"| RAW
  CI -->|"X-Hub-Signature-256"| RAW
  RAW --> HMAC
  HMAC -->|"Invalid / Unregistered"| DB_DLQ
  HMAC -->|"Verified"| NORM --> DIFF
  DIFF --> DB_ACT & DB_SNAP & DB_DLQ
  HMAC -.->|"Lookup encrypted secret"| DB_STORES

  CLIENT --> JSON --> GQL -->|"HTTPS GraphQL 2026-10"| S1
  AUTH --> DB_STORES & DB_ACT
  DASH -->|"X-Store-Key / X-Master-Admin-Key"| JSON --> AUTH
```

### Production Scaling Topology (Proposed Queue & PostgreSQL Evolution)

```mermaid
flowchart LR
  WH["Shopify / CI Webhooks"] --> INGEST["Stateless Ingestion API<br/>(Verify HMAC + Enqueue < 200ms)"]
  INGEST -->|"200 OK"| WH
  INGEST --> Q["Durable Queue (SQS / BullMQ)<br/>Partitioned by store_id"]
  Q --> WORKERS["Worker Pool<br/>(Normalize, Enrich via Shopify Events API, Diff)"]
  Q -->|"After max retries"| DLQ["Dead-Letter Queue + Alerting"]
  WORKERS --> PG[("PostgreSQL (Partitioned activities)<br/>+ KMS Envelope Encryption")]
  PG --> API["Tenant-Scoped Query API<br/>(RBAC / App Bridge Session Tokens)"]
  API --> UI["Master Logs Dashboard + SIEM / CSV Export"]
```

---

## 2. Platform-Limitations Coverage Matrix (Section 3.10)

| Activity Category / Capability | Verified in MVP | Shopify Platform Behavior & Limitations | How This System Handles It |
| --- | --- | --- | --- |
| **Product CRUD & Inventory (`Part 2`)** | Yes (`GET`, `POST`, `PUT`, `DELETE`) | Admin API `2026-10` uses `ProductCreateInput` / `ProductUpdateInput` (`product:` arg) and forbids direct `inventoryQuantity` mutation on products. Inventory mutations require `@idempotent(key:)`. | Separates variant price updates (`productVariantsBulkUpdate`) from inventory (`inventoryItemUpdate` -> `inventorySetQuantities` / `inventoryAdjustQuantities` with `inventoryActivate` fallback). |
| **Product Webhook Events (`products/create`, `update`, `delete`)** | Yes (`POST /api/webhooks/shopify`) | Standard resource webhooks deliver **post-change payload only** and **omit human actor identity** (`admin_graphql_api_id` + `updated_at` present; no staff user ID). | Stores timestamped `resource_snapshots` to compute field diffs on 2nd+ updates; marks 1st update `partial_after_only`; labels actor explicitly as `Unknown / not supplied by event source`. |
| **Collection Events (`collections/create`, `update`, `delete`)** | Yes (`POST /api/webhooks/shopify`) | Smart/manual collection payloads include title, handle, sort order, and `updated_at`, but omit who triggered the edit and prior state. | Normalizes under `collections` category, diffs against prior collection snapshot when in-order, and preserves honest unknown-actor attribution. |
| **Discount Events (`discounts/create`, `update`, `delete`)** | Yes (`POST /api/webhooks/shopify`) | GraphQL-backed discount webhooks expose `admin_graphql_api_id`, `title`, and `status`, with limited inline rule details and no staff user ID. | Normalizes under `discounts` category; logs status/title changes honestly without fabricating missing rule details. |
| **Theme & Code Deployments (`git_ci_cd` + `themes/*`)** | Yes (`POST /api/webhooks/deployments` + `themes/*`) | Shopify `themes/create`, `themes/update`, `themes/publish` notify theme metadata changes (name, role), **not** individual Liquid file diffs or Theme Editor vs API caller identity. | Tracks Git/CI deployments with verified `author`, `commitSha`, `branch`, and `targetThemeId` via `X-Hub-Signature-256`; distinguishes `git_ci_cd` (`verified` actor) from Shopify `themes/*` (`unknown` actor). |
| **Human / Collaborator Attribution** | Honest labeling (`unknown` vs `verified`) | Standard Shopify webhooks do **not** contain staff/collaborator user IDs. Shopify GraphQL `events` (`BasicEvent`) exposes `attributeToUser` / `attributeToApp` for select admin events, while full staff audit logs are restricted to Shopify Plus / Admin Security UI. | Never guesses "Store Owner" or "Admin". Marks standard webhooks `attributionStatus: 'unknown'` (`Unknown / not supplied by event source`) and documents supplemental `events` enrichment worker for production. |
| **Pages, Blogs, Settings & Staff Permissions** | Documented gap | Shopify does not provide unified webhooks for every Admin action (e.g., navigation menus, staff permission changes, or all theme customizer clicks). | Explicitly scoped out of unverified claims; recommended supplemental polling of Shopify GraphQL `events(query: ...)` within API rate limits. |

---

## 3. Section 3.11 Architecture Walkthrough — Q&A Defense

The seven answers below trace directly to the implemented Express + `node:sqlite` + GraphQL `2026-10` codebase (verified end-to-end against `kuswv1-w1.myshopify.com` via `cloudflared` -> `localhost:4000` for Steps `3a–3f`, alongside `21/21` automated tests) and explicitly separate verified prototype behavior from proposed production scaling extensions.

### Q1. How would you onboard, authenticate, and disconnect multiple Shopify stores securely?
- **MVP Implementation (`src/services/storeService.js`, `src/utils/crypto.js`, `src/middleware/tenantAuth.js`):**
  1. **Onboarding (`POST /api/stores/connect`):** Protected by `X-Master-Admin-Key`. Normalizes `shopDomain`, encrypts the store's webhook signing secret and optional Admin token using **AES-256-GCM** (`aes-256-gcm:v1:<iv>:<tag>:<ciphertext>`) keyed from `MASTER_ENCRYPTION_KEY`, generates a per-store API key (`msk_...`), and stores only its **SHA-256 digest** (`api_key_hash`). In `NODE_ENV=production`, missing `MASTER_ENCRYPTION_KEY` fails loudly with HTTP `503`.
  2. **Tenant Authentication:** Every read endpoint (`/api/stores`, `/api/activities*`) enforces `X-Store-Key` (bound strictly to `req.auth.storeId`) or `X-Master-Admin-Key`. Cross-store queries using a tenant key return `403 Forbidden`.
  3. **Disconnection (`POST /api/stores/:id/disconnect`):** Sets `installation_status = 'disconnected'` and `disconnected_at_utc`, which immediately blocks incoming webhooks (`404`) and invalidates the store's `X-Store-Key` (`401`) while preserving historical audit logs for compliance.
- **Production Evolution:** Use Shopify OAuth / App Bridge Session Tokens for merchant onboarding, envelope-encrypt store tokens via AWS/GCP KMS, and replace static headers with short-lived HttpOnly JWTs + RBAC (`store_memberships`).

### Q2. How do you verify, deduplicate, and process webhook deliveries?
- **Raw-Body Verification (`src/app.js`, `src/routes/masterWebhookRoutes.js`):**
  - **Zero global `express.json()`**: `/api/webhooks/*` mounts route-scoped `express.raw({ type: 'application/json', limit: '1mb' })` before any JSON middleware so whitespace/key-order bytes are preserved identically to Shopify's payload.
  - Resolves the active store by `X-Shopify-Shop-Domain`, decrypts its AES-256-GCM secret, and verifies `X-Shopify-Hmac-Sha256` using `crypto.timingSafeEqual`. Failed verifications return `401` and log a `dead_letter` entry in `webhook_deliveries`.
- **Idempotency & Deduplication (`src/services/activityService.js`):**
  - Uses `X-Shopify-Webhook-Id` (or SHA-256 body fallback) as `source_event_id` with a SQLite **`UNIQUE(store_id, source_event_id)`** constraint (`INSERT OR IGNORE` inside an atomic transaction). Duplicate retries are recorded as `duplicate` in `webhook_deliveries` and return HTTP `200` without duplicating activity rows.

### Q3. How will the system handle events that arrive late or out of order?
- **Dual Timestamps (`src/utils/time.js`, `src/services/activityService.js`):**
  - Stores both `event_timestamp_utc` (from Shopify's `updated_at` / `created_at`) and `received_at_utc`, plus `ingestion_delay_ms`, so network/retry delays are transparent in the UI.
- **Timestamp-Safe Snapshot Guard:**
  - `resource_snapshots` stores `last_event_timestamp_utc` alongside the latest `snapshot_json`.
  - If an arriving webhook has `eventTimestampUtc < existingSnapshot.last_event_timestamp_utc`, it is persisted with **`is_out_of_order = 1`** and **`diff_status = 'unavailable'`** (explaining that a newer snapshot already exists), and **never overwrites** the newer snapshot.

### Q4. How will you identify the actor when a webhook does not include a user identity?
- **Honest Attribution (`src/services/activityNormalizer.js`):**
  - Shopify resource webhooks (`products/update`, `collections/create`, etc.) do not carry the human admin user's ID or email. Our system **never guesses** `"Store Owner"` or `"Admin"`.
  - Unattributed events are explicitly marked `actorType: 'unknown'`, `actorName: 'Unknown / not supplied by event source'`, and `attributionStatus: 'unknown'`, highlighted with an amber badge in `/dashboard`.
  - When an event comes from a verified pipeline (`git_ci_cd`) or explicit app context, `actorType` (`deployment_system` / `app` / `human`) and `attributionStatus: 'verified'` are recorded.
- **Production Supplement:** An async enrichment worker can query Shopify Admin GraphQL `events(first: 10, query: ...)` around `event_timestamp_utc` to read `BasicEvent.attributeToUser` and `attributeToApp` where Shopify exposes them (while still documenting Shopify Plus Audit Log boundaries).

### Q5. How will you capture theme code changes made through Git/CI versus Shopify Admin?
- **Two Explicit Pipelines (`src/routes/masterWebhookRoutes.js`, `src/services/activityNormalizer.js`):**
  1. **Git / CI-CD (`POST /api/webhooks/deployments`):** Verified via `X-Hub-Signature-256` (`DEPLOYMENT_WEBHOOK_SECRET`), capturing `repository`, `branch`, `commitSha`, `commitMessage`, `targetThemeId`, and verified `author` under `category: 'themes_and_code'`, `sourceSurface: 'git_ci_cd'`.
  2. **Shopify Admin / Theme Editor (`POST /api/webhooks/shopify` with `themes/*`):** Captures `themes/create`, `themes/update`, and `themes/publish` under `sourceSurface: 'shopify_webhook'`, transparently documenting that Shopify does not emit Liquid file-level diffs or the Theme Editor user's identity in theme webhooks.

### Q6. How would you scale ingestion and querying as the number of stores and events grows?
- **Async Decoupling:** Keep HTTP ingestion strictly under ~50–100 ms (verify HMAC + push raw payload + metadata to SQS / Redis BullMQ -> return `200 OK` immediately so Shopify never times out at 5s and disables webhooks).
- **Worker & DB Scaling:**
  - Autoscale stateless consumer workers partitioned by `store_id` (preserving per-store ordering where helpful, while still keeping the timestamp guard).
  - Migrate SQLite to **PostgreSQL** with monthly range partitioning on `event_timestamp_utc`, composite indexes `(store_id, event_timestamp_utc DESC)` and `(store_id, category, action)`, and cursor-based keyset pagination for deep history.
  - Offload `raw_payload` JSON blobs >90 days to S3/Glacier or Parquet for cold compliance queries.

### Q7. What data should be retained, for how long, and who should be allowed to access it?
- **Retention Policy:**
  - `activities` & `webhook_deliveries`: 90 days hot in operational DB (fast dashboard filtering & diff inspection), 1–7 years cold archive in object storage for compliance.
  - `resource_snapshots`: latest snapshot per active resource; purged upon store disconnect + configurable grace window (e.g., 30 days).
- **Privacy & PII Minimization:**
  - Never persist customer payment data, customer addresses, or raw tokens/secrets in `activities` or structured logs (`src/utils/logger.js` recursively redacts `token`, `secret`, `hmac`, `email`, `phone`, `address`).
  - CSV exports (`GET /api/activities/export`) sanitize spreadsheet formulas (`=`, `+`, `-`, `@` prefixed with `'`) and enforce tenant isolation.
- **RBAC Access Model (Production):** `master_admin` (cross-store + connect/disconnect), `agency_auditor` (cross-store read-only), `store_owner` (single-store read + export + disconnect), and `store_viewer` (single-store UI read-only, no CSV export).

---

## 4. Optional Bonus Challenges Coverage (All 13 Items)

### Part 2 — Optional Bonus Challenges (6 Items)

| # | Bonus Challenge | Status | Evidence / Reason |
| --- | --- | --- | --- |
| 1 | Bulk product updates using GraphQL or Shopify Bulk Operations | **NOT DONE** | Implemented single-product `productUpdate` + `productVariantsBulkUpdate`; bulk operations (`bulkOperationRunMutation`) were out of scope for the focused MVP. |
| 2 | Bulk product import with progress/status tracking | **NOT DONE** | No CSV/bulk product import job endpoint or job-status tracker implemented. |
| 3 | Inventory synchronization with appropriate location handling | **DONE** | `src/services/inventoryService.js` resolves active `Location` GIDs (`GET_LOCATIONS_QUERY`), enables tracking (`inventoryItemUpdate`), sets/adjusts quantities with `@idempotent(key:)`, and falls back to `inventoryActivate @idempotent` (`tests/inventory.test.js`). |
| 4 | Product search with filters and cursor pagination | **DONE** | `GET /api/products` (`src/services/productService.js`, `src/middleware/requestValidator.js`) supports `search`, `status` (`ACTIVE`/`DRAFT`/`ARCHIVED`), and bidirectional cursor pagination `first`/`after` and `last`/`before` (`tests/products.test.js`). |
| 5 | Caching for frequently accessed read operations | **NOT DONE** | Product reads query Shopify Admin GraphQL directly without an in-memory/Redis response cache layer. |
| 6 | Retry queue or dead-letter handling for failed asynchronous jobs | **NOT DONE** | Part 2 uses synchronous exponential-backoff retries (`src/services/shopifyClient.js`) rather than an async job queue; Part 3 separately persists failed webhook deliveries as `dead_letter` in `webhook_deliveries`. |

### Part 3 — Optional Bonus Challenges (7 Items)

| # | Bonus Challenge | Status | Evidence / Reason |
| --- | --- | --- | --- |
| 7 | Real-time dashboard refresh using Server-Sent Events or WebSockets | **NOT DONE** | `src/public/dashboard.html` provides an optional 5-second polling auto-refresh toggle instead of SSE/WebSockets. |
| 8 | Email or Slack alerts for selected high-risk activities | **NOT DONE** | No outbound email/Slack alerting integration implemented in the MVP. |
| 9 | Flag changes made outside approved deployment windows | **NOT DONE** | No deployment-window schedule enforcement or out-of-window flagging rule implemented. |
| 10 | Identify unknown actors and highlight events with incomplete attribution | **DONE** | `src/services/activityNormalizer.js` emits `actorName: 'Unknown / not supplied by event source'` (`attributionStatus: 'unknown'`), `src/public/dashboard.html` highlights them with an amber badge, and `GET /api/activities/summary` counts `unknownActorEvents` (verified live in Step `3e` & `tests/masterLogs.test.js`). |
| 11 | Export filtered activity logs to CSV | **DONE** | `GET /api/activities/export` (`src/routes/activityRoutes.js`, `src/services/activityService.js`) streams RFC-4180 CSV with IST timestamps, active query filters, tenant isolation, and formula-injection escaping (verified live in Step `3f` & `tests/masterLogs.test.js`). |
| 12 | Compare before/after values and present a readable field-level diff | **DONE** | `computeFieldDiff()` + timestamp-safe `resource_snapshots` (`src/services/activityService.js`) computes `changedFields`, `previousValues`, and `updatedValues`, rendered in `/dashboard`'s detail modal (verified live in Step `3f` & `tests/masterLogs.test.js`). |
| 13 | Add a Git/CI integration for theme code deployment audit events | **DONE** | `POST /api/webhooks/deployments` (`src/routes/masterWebhookRoutes.js`, `src/services/activityNormalizer.js`) verifies `X-Hub-Signature-256` and records `themes_and_code` / `git_ci_cd` events with `author`, `commitSha`, `branch`, and `targetThemeId` (`tests/masterLogs.test.js`). |

