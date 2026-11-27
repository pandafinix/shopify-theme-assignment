# Shopify Technical Assignment — Part 2: Product Management & Webhook Backend

**Self-Contained Directory:** `shopify-backend-assignment/` (ready for standalone repository migration)  
**Stack:** Node.js (`>=22.5.0`), Express 4, Shopify Admin GraphQL API (`2026-10`), `node:sqlite` (SQLite persistence)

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
| `write_products` | `POST /api/products`, `PUT /api/products/:id` | Execute `productCreate`, `productUpdate`, and `productVariantsBulkUpdate`. |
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
│   │   ├── requestValidator.js        # Query/body validation + 422 rejection of product.inventoryQuantity
│   │   └── errorHandler.js            # Structured error responses
│   ├── routes/
│   │   ├── productRoutes.js           # GET /api/products, GET /:id, POST /, PUT /:id
│   │   └── webhookRoutes.js           # POST /api/webhooks/products-update, GET /api/webhooks/events
│   ├── services/
│   │   ├── shopifyClient.js           # Fetch GraphQL client with 429/THROTTLED/network retry backoff
│   │   ├── inventoryService.js        # Location-aware tracked + set/activate/adjust inventory logic
│   │   ├── productService.js          # Product & variant orchestration
│   │   └── webhookService.js          # Atomic SQLite deduplication & persistence
│   └── utils/
│       ├── errors.js                  # Typed HTTP error classes (400, 401, 404, 422, 429, 502, 503)
│       └── logger.js                  # Structured JSON logger with recursive secret/PII redaction
├── postman/
│   └── shopify-backend-assignment.postman_collection.json
├── tests/
│   ├── products.test.js
│   ├── inventory.test.js
│   ├── webhooks.test.js
│   └── shopifyClient.test.js
├── .env.example
└── package.json
```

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
- **API Key Storage:** Generated `X-Store-Key` credentials (`mpsk_...`) are shown once at `POST /api/stores/connect` and stored only as a SHA-256 digest (`api_key_hash`).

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

> **Note:** Full Part 3 architecture diagram, walkthrough Q&A defense notes (Section 3.11), and Shopify platform limitation summary will be finalized in the post-live-testing polish milestone.

