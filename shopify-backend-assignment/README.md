# Shopify Technical Assignment — Parts 2 & 3: Product Management, Webhooks & Centralized Master Logs

**Self-Contained Directory:** `shopify-backend-assignment/` (ready for standalone repository migration)  
**Stack:** Node.js (`>=22.5.0`), Express 4, Shopify Admin GraphQL API (`2026-10`), `node:sqlite` (SQLite persistence with `schema_migrations`)  
**Deep-Dive Docs:** See [`ARCHITECTURE-AND-WALKTHROUGH.md`](./ARCHITECTURE-AND-WALKTHROUGH.md) for the full Mermaid diagrams, Platform-Limitations Coverage Matrix, and all 7 Section 3.11 Walkthrough Q&A defense answers.

---

## 1. Shopify API Version & Verification

- **Admin GraphQL API Version:** **`2026-10`** (October 2026 stable release; today's date is November 27, 2026).
- **Verification Citations:**
  1. `Shopify/shopify-app-js` (`packages/apps/shopify-api/lib/types.ts`): `ApiVersion.October26 = '2026-10'` confirms `2026-10` is the current stable quarterly API version.
  2. `Shopify/shopify-app-template-react-router` (`shopify.app.toml` and `app/routes/app._index.tsx`): confirms `api_version = "2026-10"` and `productCreate(product: $product)` (`ProductCreateInput!`) + `productVariantsBulkUpdate(productId: $productId, variants: $variants)`.
  3. `Shopify/claude-for-commerce-examples` (`merchant/api/queries.py`): confirms `productUpdate(product: $product)` (`ProductUpdateInput!`) and that since **`2026-04+`**, inventory mutations (`inventoryActivate`, `inventorySetQuantities`, `inventoryAdjustQuantities`) **require the `@idempotent(key: $idempotencyKey)` directive**.

---

## 2. Required Shopify Admin Scopes (Least Privilege)

Configure only these 5 scopes on your Shopify Custom/Dev App:

| Scope | Used By | Justification |
| :--- | :--- | :--- |
| `read_products` | `GET /api/products`, `GET /api/products/:id`, `PUT /api/products/:id` | Read paginated products, variants, and linked `InventoryItem` GIDs. |
| `write_products` | `POST /api/products`, `PUT /api/products/:id`, `DELETE /api/products/:id` | Execute `productCreate`, `productUpdate`, `productVariantsBulkUpdate`, and `productDelete`. |
| `read_inventory` | `GET /api/products/:id` | Read `InventoryItem.tracked` status and `InventoryLevel` quantities per location. |
| `write_inventory` | `POST /api/products`, `PUT /api/products/:id` | Execute `inventoryItemUpdate`, `inventoryActivate`, `inventorySetQuantities`, and `inventoryAdjustQuantities`. |
| `read_locations` | `POST /api/products`, `PUT /api/products/:id` | Query active fulfillment `Location` GIDs when `locationId` is not explicitly provided. |

*(Not requested: `read_orders`, `write_orders`, `read_customers`, `write_themes`, etc. — strictly excluded per least privilege.)*

---

## 3. Architecture & Route-Scoped Middleware Order

```text
shopify-backend-assignment/
├── server.js                          # HTTP entrypoint (0.0.0.0:PORT) + graceful SQLite shutdown
├── src/
│   ├── app.js                         # Route-scoped middleware order (raw webhooks vs JSON API)
│   ├── config/env.js                  # Env loader + placeholder credential detection
│   ├── db/database.js                 # node:sqlite initialization & webhook_events schema
│   ├── graphql/
│   │   ├── queries.js                 # GET_PRODUCTS_QUERY, GET_PRODUCT_BY_ID_QUERY, GET_LOCATIONS_QUERY
│   │   └── mutations.js               # 2026-10 mutations + @idempotent(key:) inventory operations
│   ├── middleware/
│   │   ├── verifyWebhook.js           # Raw-Buffer HMAC-SHA256 verification (crypto.timingSafeEqual)
│   │   ├── tenantAuth.js              # X-Store-Key / X-Master-Admin-Key tenant enforcement
│   │   ├── requestValidator.js        # Query/body validation + 422 rejection of product.inventoryQuantity
│   │   └── errorHandler.js            # Structured error responses
│   ├── routes/
│   │   ├── productRoutes.js           # GET /api/products, GET /:id, POST /, PUT /:id, DELETE /:id
│   │   ├── webhookRoutes.js           # POST /api/webhooks/products-update, GET /api/webhooks/events
│   │   ├── storeRoutes.js             # POST /api/stores/connect, /:id/disconnect, GET /api/stores
│   │   ├── masterWebhookRoutes.js     # POST /api/webhooks/shopify, POST /api/webhooks/deployments
│   │   └── activityRoutes.js          # GET /api/activities, /summary, /export, /:id
│   ├── services/
│   │   ├── shopifyClient.js           # GraphQL client: getToken() 24h refresh + 429/THROTTLED backoff
│   │   ├── inventoryService.js        # Location-aware tracked + set/activate/adjust inventory logic
│   │   ├── productService.js          # Product & variant orchestration
│   │   ├── webhookService.js          # Part 2 atomic SQLite deduplication & persistence
│   │   ├── storeService.js            # Multi-store onboarding with AES-256-GCM & SHA-256 keys
│   │   ├── activityNormalizer.js      # Event classification + honest actor attribution
│   │   └── activityService.js         # Part 3 deduplication, out-of-order guard, snapshot diff, CSV
│   ├── utils/
│   │   ├── errors.js                  # Typed HTTP error classes (400, 401, 403, 404, 422, 429, 502, 503)
│   │   ├── logger.js                  # Structured JSON logger with recursive secret/PII redaction
│   │   ├── crypto.js                  # AES-256-GCM encryption, SHA-256 API key hash, timingSafeEqual
│   │   └── time.js                    # UTC ISO-8601 & Asia/Kolkata (IST) formatters
│   └── public/
│       └── dashboard.html             # Master Logs Dashboard (GET /dashboard)
├── postman/
│   └── shopify-backend-assignment.postman_collection.json
├── tests/
│   ├── products.test.js
│   ├── inventory.test.js
│   ├── webhooks.test.js
│   ├── shopifyClient.test.js
│   └── masterLogs.test.js
├── ARCHITECTURE-AND-WALKTHROUGH.md    # Mermaid diagrams, Section 3.11 Q&A, Coverage Matrix
├── .env.example
└── package.json
```

### Authentication & 24-Hour Token Refresh (`getToken()` + `client_credentials` Grant)
Shopify Dev Dashboard custom apps issue short-lived Admin API access tokens (`expires_in: 86399` seconds / ~24 hours) via the OAuth `client_credentials` grant rather than permanent static tokens:
- **Configuration (`src/config/env.js`):** Supports `SHOPIFY_ADMIN_ACCESS_TOKEN` (initial or static token) alongside `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`.
- **Automatic Refresh (`src/services/shopifyClient.js` -> `getToken(forceRefresh)`):**
  1. Checks an in-memory cached token against `cachedTokenExpiresAtMs - 60_000` (a **60-second safety margin** before the 24-hour expiry).
  2. When no valid token is cached (or `forceRefresh = true`), `getToken()` issues `POST https://{SHOPIFY_SHOP_DOMAIN}/admin/oauth/access_token` (`Content-Type: application/x-www-form-urlencoded`) with `grant_type=client_credentials`, `client_id`, and `client_secret`, then caches the returned `access_token` and `expires_in`.
  3. If an in-flight GraphQL request receives **HTTP `401 Unauthorized`** (e.g., a pre-seeded 24h token expired mid-run), `request()` invokes `await getToken(true)` and automatically retries the GraphQL call once with the refreshed token.

### Proof of Route-Scoped Raw Body Middleware Order (`src/app.js`)
No global `express.json()` is registered anywhere on `app`. Instead, parsers are strictly scoped per mount path in `src/app.js`:
1. **`app.use('/api/webhooks', express.raw({ type: 'application/json', limit: '1mb' }), createWebhookRouter(...))`**
   - Only `express.raw()` runs on `/api/webhooks`. `req.body` arrives at `verifyShopifyWebhook` as an untouched `Buffer` of the exact wire bytes.
   - `verifyShopifyWebhook` asserts `Buffer.isBuffer(req.body)` before computing `HMAC-SHA256` with `crypto.timingSafeEqual`, and only parses JSON (`JSON.parse(req.body.toString('utf8'))`) **after** cryptographic verification succeeds.
2. **`app.use('/api/products', express.json({ limit: '1mb' }), createProductRouter(...))`**
   - JSON parsing is isolated strictly to `/api/products` and never touches `/api/webhooks`.

---

## 4. Webhook Persistence & Restart Caveats

- **Storage Mechanism:** Verified `products/update` webhook deliveries are persisted in an embedded **SQLite** database via Node.js 22's built-in `node:sqlite` (`DatabaseSync`), located at `WEBHOOK_DB_PATH` (default `./data/backend.sqlite`, gitignored) with `PRAGMA journal_mode = WAL`.
- **Atomic Idempotency:** The `webhook_events` table enforces `webhook_id TEXT NOT NULL UNIQUE` (`X-Shopify-Webhook-Id`, or SHA-256 of the raw body if omitted in manual local testing) using `INSERT OR IGNORE`. Duplicate deliveries return `200 OK` with `{ received: true, duplicate: true }` without creating duplicate rows.
- **Restart & Scaling Caveats:**
  - **Single-node restarts:** Because `./data/backend.sqlite` is file-backed on local disk, recorded webhook events and idempotency keys **survive Node process restarts** (verified by `tests/webhooks.test.js`).
  - **Ephemeral containers / multi-instance scaling:** If deployed to ephemeral container filesystems (e.g., serverless functions or containers without a persistent volume) or scaled horizontally across multiple replicas, local SQLite files are not shared across instances. In production, swap `src/db/database.js` to a managed **PostgreSQL** instance (preserving the exact `UNIQUE(webhook_id)` constraint) and/or **Redis** for sub-millisecond deduplication.

---

## 5. Why Inventory Is Never Modified via Product/Variant Fields

In Shopify's data model, inventory quantities live on `InventoryLevel` resources keyed by `(InventoryItem, Location)` — not as mutable scalar fields on `Product` or `ProductVariant`:
- `POST /api/products` and `PUT /api/products/:id` **explicitly reject** `inventoryQuantity` on product/variant inputs with `422 Unprocessable Entity`.
- Instead, callers pass `inventory: { quantity, locationId?, reason? }` (absolute set) or `inventory: { delta, locationId?, reason? }` (relative adjustment).
- `inventoryService.js` resolves an active `Location` GID, ensures `InventoryItem.tracked = true` via `inventoryItemUpdate`, and executes `inventorySetQuantities @idempotent(key: $idempotencyKey)` (automatically falling back to `inventoryActivate @idempotent` if the item is not yet stocked at that location) or `inventoryAdjustQuantities @idempotent(key: $idempotencyKey)`.

---

## 6. Setup, Configuration & Testing

### Installation
```bash
cd shopify-backend-assignment
npm install
cp .env.example .env
# Fill SHOPIFY_SHOP_DOMAIN, SHOPIFY_ADMIN_ACCESS_TOKEN, and SHOPIFY_WEBHOOK_SECRET in .env
```

### Run Automated Test Suite
```bash
npm test
```

### Start the Server
```bash
npm start
# Listening on http://0.0.0.0:4000
```

### Sample `curl` Requests

```bash
# Health check
curl http://localhost:4000/health

# Cursor-paginated ACTIVE products
curl "http://localhost:4000/api/products?first=5&status=ACTIVE"

# Create product + variant price + initial inventory
curl -X POST http://localhost:4000/api/products \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{
    "title": "Merino Crewneck",
    "vendor": "Northwind",
    "status": "DRAFT",
    "variant": { "price": "129.00", "sku": "NW-001" },
    "inventory": { "quantity": 25 }
  }'

# Update product, variant pricing, and location inventory
curl -X PUT http://localhost:4000/api/products/8001001 \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{
    "status": "ACTIVE",
    "variants": [{ "id": "9001001", "price": "119.00" }],
    "inventory": { "locationId": "gid://shopify/Location/68712345678", "quantity": 40 }
  }'

# Delete a product
curl -X DELETE http://localhost:4000/api/products/8001001
```

### Postman Collection
Import `postman/shopify-backend-assignment.postman_collection.json`. Update the collection variables (`baseUrl`, `webhookSecret`, `productId`, `variantId`, `locationId`). The webhook request includes a pre-request script that computes `X-Shopify-Hmac-Sha256` directly from the raw body.

---

## 7. Known Limitations (Part 2)
- **Live Shopify Sandbox Execution:** Because this workspace does not have live store credentials in `.env` (and outbound internet access excludes `*.myshopify.com`), automated tests verify HTTP routing, raw-body HMAC verification, SQLite persistence, retry/backoff, and GraphQL query/mutation contracts against mocked `fetchFn` / `shopifyClient` adapters; live end-to-end GraphQL calls should be smoke-tested against your Shopify dev store once `.env` is populated.
- **`node:sqlite` Stability Flag:** Node.js 22.22 emits an `ExperimentalWarning` once on startup for `node:sqlite`; this does not affect functionality and requires zero native C++ compilation.
- **Single-Variant Convenience on `POST /api/products`:** Creating a multi-option matrix (`productOptions` + `productVariantsBulkCreate`) is omitted in favor of configuring the default variant created by `productCreate`, which keeps the core CRUD contract focused.

---

## 8. Part 3 — Centralized Master Logs MVP

### Endpoints & UI
| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /dashboard` | Public HTML shell (queries require API key header) | Centralized Master Logs dashboard with IST (`Asia/Kolkata`) display, filters, detail drawer, and CSV export |
| `POST /api/stores/connect` | `X-Master-Admin-Key` | Connect a Shopify store, encrypt its webhook secret/token at rest, and issue a per-store `X-Store-Key` |
| `POST /api/stores/:id/disconnect` | `X-Master-Admin-Key` | Disconnect a store (blocks further webhooks and revokes its `X-Store-Key`) |
| `GET /api/stores` | `X-Store-Key` or `X-Master-Admin-Key` | List accessible connected stores (returns metadata only, never secrets/hashes) |
| `POST /api/webhooks/shopify` | Per-store raw-body HMAC (`X-Shopify-Hmac-Sha256`) | Multi-store Shopify webhook ingestion (`products/*`, `collections/*`, `discounts/*`, `themes/*`) |
| `POST /api/webhooks/deployments` | CI/CD HMAC (`X-Hub-Signature-256`) | Theme / code deployment ingestion (`git_ci_cd`) with verified commit author attribution |
| `GET /api/activities` | `X-Store-Key` or `X-Master-Admin-Key` | Filterable, paginated activity feed (`storeId`, `category`, `action`, `actorType`, `search`, `from`, `to`, `limit`, `offset`) |
| `GET /api/activities/summary` | `X-Store-Key` or `X-Master-Admin-Key` | Aggregate counts (total events, active stores, unknown actor events, out-of-order events, dead-letter deliveries) |
| `GET /api/activities/:id` | `X-Store-Key` or `X-Master-Admin-Key` | Full activity detail including before/after diff and attribution metadata |
| `GET /api/activities/export` | `X-Store-Key` or `X-Master-Admin-Key` | Formula-safe CSV export with IST timestamps |

### Secret Encryption at Rest (`AES-256-GCM`)
Plaintext webhook secrets and Admin tokens are **never** persisted to SQLite (`stores` table):
- **Algorithm:** Authenticated **AES-256-GCM** (`src/utils/crypto.js`), encoded as `aes-256-gcm:v1:<12-byte-iv-hex>:<16-byte-auth-tag-hex>:<ciphertext-hex>`.
- **Key Management:** Derived from the `MASTER_ENCRYPTION_KEY` environment variable (64 hex characters / 32 bytes; in non-production environments without a key set, a deterministic process-local SHA-256 fallback is used solely for local tests; `NODE_ENV=production` fails loudly with HTTP `503` if `MASTER_ENCRYPTION_KEY` is missing).
- **API Key Storage:** Generated `X-Store-Key` credentials (`msk_...`) are shown once at `POST /api/stores/connect` and stored only as a SHA-256 digest (`api_key_hash`).

### Tenant Authorization & Production RBAC Design
- **Current MVP Enforcement (`src/middleware/tenantAuth.js`):**
  - All store and activity read endpoints require either `X-Store-Key` (tenant-scoped) or `X-Master-Admin-Key` (cross-store admin); unauthenticated calls return `401 Unauthorized`.
  - Requests using `X-Store-Key` are strictly bound to `req.auth.storeId`. Supplying `?storeId=<other-store>` or requesting `/api/activities/:id` belonging to another store returns `403 Forbidden`.
  - Disconnecting a store via `POST /api/stores/:id/disconnect` immediately blocks webhook ingestion (`404`) and invalidates its `X-Store-Key` (`401`).
- **Production RBAC & Session Auth Design:**
  - Replace static headers on `/dashboard` with **Shopify App Bridge Session Tokens** (embedded admin) and **OIDC / SSO + short-lived HttpOnly JWT cookies** for agency operators.
  - Introduce a `users` + `store_memberships(user_id, store_id, role)` RBAC model with roles `master_admin` (all stores + onboarding), `agency_auditor` (read-only cross-store), `store_owner` (single-store read + disconnect), and `store_viewer` (single-store read-only, no CSV export).
  - Store `MASTER_ENCRYPTION_KEY` in AWS KMS / GCP KMS with envelope-encrypted data keys (`DEK` rotated per quarter) instead of a static env var.

### Click-by-Click Live Dev-Store Demo Script (Screen Recording)
1. **Start the server & tunnel:**
   - Populate `.env` with `SHOPIFY_SHOP_DOMAIN`, `SHOPIFY_ADMIN_ACCESS_TOKEN`, `SHOPIFY_WEBHOOK_SECRET`, `MASTER_ENCRYPTION_KEY` (`openssl rand -hex 32`), and `MASTER_ADMIN_KEY`.
   - Run `npm start` in `shopify-backend-assignment/` (port `4000`) and expose it over HTTPS via Cloudflare Tunnel or ngrok (`https://<tunnel-host>`).
2. **Connect your dev store to Master Logs:**
   - Run `POST /api/stores/connect` with `X-Master-Admin-Key` and your dev store's domain + webhook signing secret. Copy the returned `storeApiKey` (`X-Store-Key`).
3. **Register webhooks on your Shopify dev store:**
   - In Shopify Admin -> **Settings -> Notifications -> Webhooks -> Create webhook** (or via Shopify App TOML / Admin GraphQL `webhookSubscriptionCreate`):
     - Event: **Product update** (`products/update`) -> URL: `https://<tunnel-host>/api/webhooks/shopify` -> Format: `JSON` -> API version: `2026-10`.
     - Optional: repeat for **Collection creation** (`collections/create`) and **Theme update** (`themes/update`).
4. **Open `/dashboard`:**
   - Visit `http://localhost:4000/dashboard`, select **Master Admin Key** (or **Tenant Store Key**), paste your key, click **Load Dashboard**, and toggle **Auto-Refresh: On (5s)**.
5. **Trigger a live change in Shopify Admin:**
   - Open **Products** in your Shopify Dev Store Admin, edit a product's **Title** and **Price**, and click **Save**.
   - Within ~1–5 seconds, the new `products / updated` row appears in `/dashboard` with:
     - **IST timestamp** (`YYYY-MM-DD HH:mm:ss IST`) alongside UTC and ingestion delay (`ms`).
     - Explicit **`Unknown / not supplied by event source`** amber badge (demonstrating honest Shopify webhook attribution limits).
     - Click the row to show the **Activity Detail** drawer (on the 2nd update to that product, show the exact **Before vs After** field diff table!).

### Redacted Sample Payloads (Per Event Type)

#### 1. `products/update` (Shopify Webhook)
```json
{
  "id": 8001001,
  "admin_graphql_api_id": "gid://shopify/Product/8001001",
  "title": "Merino Wool Sweater",
  "handle": "merino-wool-sweater",
  "status": "active",
  "vendor": "Northwind Apparel",
  "product_type": "Knitwear",
  "variants": [
    { "id": 9001001, "title": "Medium / Navy", "price": "119.00" }
  ],
  "updated_at": "2026-11-27T10:15:00Z"
}
```

#### 2. `collections/create` (Shopify Webhook)
```json
{
  "id": 4401001,
  "admin_graphql_api_id": "gid://shopify/Collection/4401001",
  "title": "Winter Essentials",
  "handle": "winter-essentials",
  "sort_order": "best-selling",
  "updated_at": "2026-11-27T11:00:00Z"
}
```

#### 3. `discounts/create` (Shopify Webhook)
```json
{
  "admin_graphql_api_id": "gid://shopify/DiscountCodeNode/777001",
  "title": "WINTER20",
  "status": "ACTIVE",
  "created_at": "2026-11-27T11:10:00Z"
}
```

#### 4. `POST /api/webhooks/deployments` (CI/CD Theme Deployment)
```json
{
  "shopDomain": "northwind-dev.myshopify.com",
  "repository": "pandafinix/shopify-theme-assignment",
  "branch": "main",
  "commitSha": "abcdef1234567890",
  "commitMessage": "Update multipurpose listing card spacing",
  "targetThemeId": "123456789",
  "author": "pandafinix",
  "deployedAt": "2026-11-27T11:30:00Z"
}
```

---

## 9. Architecture Diagram, Coverage Matrix & Live Smoke-Test Status

```mermaid
flowchart LR
  Stores["Shopify Stores A..N<br/>(products/*, collections/*, discounts/*, themes/*)"] -->|"X-Shopify-Hmac-Sha256"| Raw["express.raw()<br/>/api/webhooks/shopify"]
  CI["Git / CI-CD<br/>(Theme Deployments)"] -->|"X-Hub-Signature-256"| RawDep["express.raw()<br/>/api/webhooks/deployments"]
  Raw & RawDep --> Verify["Decrypt AES-256-GCM Secret<br/>+ timingSafeEqual HMAC"]
  Verify --> Norm["Normalize + Deduplicate<br/>+ Snapshot Diff + IST"]
  Norm --> DB[("SQLite (WAL)<br/>stores, activities,<br/>resource_snapshots, webhook_deliveries")]
  DB --> Tenant["tenantAuth.js<br/>(X-Store-Key / X-Master-Admin-Key)"]
  Tenant --> Dash["GET /dashboard + CSV Export"]
```

### Platform-Limitations Coverage Matrix (Summary)
| Capability | Status in MVP | Honest Boundary |
| --- | --- | --- |
| Product CRUD + `@idempotent` Inventory (`2026-10`) | Verified (`GET/POST/PUT/DELETE`) | Direct `inventoryQuantity` on product/variant rejected with `422`. |
| Multi-store `products/*`, `collections/*`, `discounts/*`, `themes/*` | Verified (`POST /api/webhooks/shopify`) | Standard webhooks omit staff actor identity (`Unknown / not supplied by event source`) and omit prior state (diff computed via timestamp-safe snapshots on 2nd+ update). |
| Git / CI-CD Theme Deployments | Verified (`POST /api/webhooks/deployments`) | Captures verified `author`, `commitSha`, `branch`, `targetThemeId`; Shopify Admin `themes/*` does not emit Liquid line-level diffs. |
| Complete Admin Activity / Plus Staff Audit Logs | Documented production supplement | Requires async Shopify GraphQL `events` (`BasicEvent`) enrichment or Shopify Plus Audit API where permitted. |

> Full diagrams, all 7 **Section 3.11 Architecture Walkthrough Q&A** answers, the detailed coverage matrix, and all **13 Optional Bonus Challenges** (`6 DONE / 7 NOT DONE`) are documented in [`ARCHITECTURE-AND-WALKTHROUGH.md`](./ARCHITECTURE-AND-WALKTHROUGH.md#4-optional-bonus-challenges-coverage-all-13-items).

### Live Dev-Store Smoke-Test Status

- **Verified Live-Test Topology:** End-to-end live verification ran locally on `http://localhost:4000` exposed via a `cloudflared` quick tunnel (`https://<tunnel>.trycloudflare.com/api/webhooks/shopify` -> `http://localhost:4000`) connected to real Shopify dev store `kuswv1-w1.myshopify.com` (Arena's ephemeral sandbox preview URL serves as an alternate single-host setup when active, whereas `cloudflared` -> local avoids sandbox egress restrictions on outbound `*.myshopify.com` calls). All credentials, signing secrets, and `msk_` keys are redacted below.
- **Quick-Tunnel Limitation (Verified in Practice):** Cloudflare quick tunnels (`trycloudflare.com`) have no uptime guarantee; if the tunnel restarts, the public URL changes and the Shopify webhook callback URL must be re-pointed in Shopify Admin (or via `webhookSubscriptionUpdate`). Production deployments should use a stable custom HTTPS domain or named Cloudflare Tunnel.

| Step | Scope | Status & Redacted Evidence |
| --- | --- | --- |
| Automated Unit & Integration Suite (`npm test`) | Parts 2 & 3 (`products`, `inventory`, `webhooks`, `shopifyClient`, `masterLogs`) | **PASSED** (`21/21` tests passing) |
| `3a` | `GET /health` (local + `cloudflared` tunnel) | **PASSED** — all configuration flags `true`, API version `2026-10` |
| `3b` | `GET /api/products` against live `kuswv1-w1.myshopify.com` | **PASSED** — returned 5 real store products (`Classic Cotton Tee`, `Mug Without Photo`, `Snow Leopard`, `Kookabura Wooden Bat`, `Duke Cricket Balls`), `hasNextPage: false` |
| `3c` | `POST` -> `PUT` -> `DELETE` `"SMOKE TEST DELETE ME"` | **PASSED** — created product (`15614008262756`), updated variant price `99.00` -> `149.00` via `PUT`, and cleaned up via `DELETE` (`deletedProductId` returned) |
| `3d` | `POST /api/stores/connect` (`kuswv1-w1.myshopify.com`) | **PASSED** — store connected with `AES-256-GCM` secret encryption at rest and SHA-256 hashed `X-Store-Key` (`[REDACTED]`) issued |
| `3e` | First live `products/update` webhook delivery | **PASSED** — HMAC verified (`200 OK`), row created with `sourceSurface: shopify_webhook`, `actorName: "Unknown / not supplied by event source"`, `eventTimestampIst: "2026-11-28 13:44:59 IST"`, `diffStatus: partial_after_only`, `ingestionDelayMs: 3013` |
| `3f` | Second live `products/update` webhook + CSV export | **PASSED** — `diffStatus: available`, `changedFields: ["variants"]`, `previousValues` `995.00` -> `updatedValues` `997.00`, `receivedAtIst` `13:47:17 IST`; `GET /api/activities/export` returned RFC-4180 CSV header + 2 rows |
| Recording Run | Live Part 3 OBS Demo (`Classic Cotton Tee` edit) | **PASSED** — `products/update`, `999.00` -> `1001.00`, event `19:29:07 IST`, ingested `19:29:09 IST`, delay `2787 ms`, `diffStatus: available`, `attributionStatus: unknown`, `isOutOfOrder: false` |


## Demo recording — Part 3 end-to-end proof

- **Video File:** [`../video/shopify-audit-demo-satyam-jha.mp4`](../video/shopify-audit-demo-satyam-jha.mp4) (~4.2 MB, 1080p30, ~1:58, silent OBS capture)

### Recorded Walkthrough Beats
1. Dashboard loaded with tenant `X-Store-Key`, `TOTAL ACTIVITIES: 3`.
2. Product price edited in Shopify Admin (`Classic Cotton Tee`: `999.00` -> `1001.00`), saved.
3. `products/update` webhook delivered to `/api/webhooks/shopify`, HMAC-SHA256 verified, normalized, persisted per tenant.
4. Dashboard reloaded (`TOTAL ACTIVITIES: 4`): new row with UTC + IST timestamps (`19:29:07` / `19:29:09`), `ingestionDelayMs: 2787`, `actorName: "Unknown / not supplied by event source"`, `sourceSurface: shopify_webhook`, `diffStatus: available`, `isOutOfOrder: false`.
5. Detail modal: `previousValues` vs `updatedValues` for `variants` (`999.00` -> `1001.00`) plus `sourceEventId` for idempotent dedupe.
6. Export CSV: RFC-4180 escaped audit trail from `/api/activities/export`.

### Reproduce the Demo
1. `npm start` here; expose port `4000` with `cloudflared tunnel --url http://localhost:4000`.
2. `POST /api/stores/connect` with `X-Master-Admin-Key`, point the Shopify `products/update` webhook at `https://<tunnel-host>/api/webhooks/shopify`, load `/dashboard` with the issued `X-Store-Key`.
3. **Verified limitation:** quick tunnels (`trycloudflare.com`) have no uptime guarantee; on restart the URL rotates and the webhook URL must be re-pointed.

