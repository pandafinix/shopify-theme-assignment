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
