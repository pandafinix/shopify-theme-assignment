# Shopify Product Management Backend API (Part 2)
**Technologies:** Node.js, Express.js, Shopify Admin GraphQL API, Webhooks, HMAC SHA-256 Authentication.  
**Target API Version:** `2025-01` (also compatible with `2024-10`)  
**Required Shopify Scopes:** `write_products`, `read_products`, `write_inventory`, `read_inventory`, `read_locations`

---

## 1. Overview & Architectural Design

This repository contains the backend implementation for **Part 2: Backend Development, GraphQL & Shopify APIs**. It provides a secure, production-ready Express API interfacing with Shopify's Admin GraphQL API to manage products, variants, and multi-location inventory levels, alongside verified webhook ingestion with deduplication.

### Key Architectural Highlights:
1. **GraphQL Admin API Integration:** All product queries, creation, and updates are executed via Shopify's GraphQL Admin API rather than legacy REST endpoints.
2. **Shopify Inventory Model Decoupling:**
   - *Design Decision:* In Shopify's data architecture, inventory is **not** a scalar attribute of a product or variant. A product variant references an `InventoryItem`, which in turn has inventory levels allocated across distinct physical/fulfillment `Location` records.
   - Simply updating variant or product fields does not adjust inventory safely and will be rejected or silently ignored.
   - We implement location resolution via `locations(first: 10)` and invoke the modern `inventorySetQuantities` and `inventoryAdjustQuantities` mutations with explicit `reason`, `locationId`, and `inventoryItemId`.
3. **Webhook Verification & Idempotency:**
   - Evaluates raw request body buffers with HMAC SHA-256 using constant-time comparison (`crypto.timingSafeEqual`) to prevent timing side-channel attacks.
   - Protects against duplicate webhook deliveries using `X-Shopify-Webhook-Id` tracking and a sliding 24-hour deduplication cache.
4. **Resilience & Rate Limit Handling:**
   - Exponential backoff with jitter on HTTP 429 (`Retry-After`) and GraphQL `THROTTLED` execution cost errors.
5. **Security & Data Privacy:**
   - Zero credential leaks in source code or application logs (tokens and secrets are masked by a redacting logger).
   - Environment-based configuration with `.env.example`.

---

## 2. Directory Structure

```
shopify-backend-assignment/
├── src/
│   ├── config/
│   │   ├── env.js                    # Validated environment configuration
│   │   └── shopify.js
│   ├── graphql/
│   │   ├── queries.js                # GraphQL query documents
│   │   └── mutations.js              # GraphQL mutations (product & inventory)
│   ├── middleware/
│   │   ├── errorHandler.js           # Central error handler
│   │   ├── requestValidator.js       # Payload validation & status code checks
│   │   └── verifyWebhook.js          # Raw-body HMAC SHA-256 verification
│   ├── routes/
│   │   ├── productRoutes.js          # GET, POST, PUT product endpoints
│   │   └── webhookRoutes.js          # Webhook ingestion & event log endpoints
│   ├── services/
│   │   ├── shopifyClient.js          # HTTP fetch client with backoff & mock fallback
│   │   ├── productService.js         # Core product business logic & transformations
│   │   ├── inventoryService.js       # Location resolution & inventorySetQuantities
│   │   └── webhookService.js         # Idempotency cache & event recording
│   ├── utils/
│   │   └── logger.js                 # Redacting structured logger
│   └── app.js                        # Express app configuration & middleware
├── tests/
│   ├── products.test.js              # Products API automated tests
│   ├── webhooks.test.js              # HMAC & idempotency tests
│   └── inventory.test.js             # Inventory service tests
├── postman/
│   └── shopify-backend-assignment.postman_collection.json # Postman collection
├── .env.example                      # Sanitized environment template
├── server.js                         # Application server entry point
├── package.json
└── README.md
```

---

## 3. Endpoints Documentation

### Health & Metadata
- **`GET /health`**
  - Returns server health, active environment, and target API version.
- **`GET /`**
  - API discovery directory listing all available routes.

### Product Management
- **`GET /api/products`**
  - Fetches products via Admin GraphQL API with cursor pagination and status filtering.
  - **Query Parameters:**
    - `first`: Number of items to retrieve (default: 10)
    - `after`: Cursor pointer for forward pagination
    - `status`: Optional filter: `ACTIVE`, `DRAFT`, or `ARCHIVED`
    - `query`: Free-text search or custom Shopify query syntax
  - **Sample Response:**
    ```json
    {
      "success": true,
      "data": [
        {
          "id": "gid://shopify/Product/8001001",
          "numericId": "8001001",
          "title": "Artisan Wool Weekender Duffel",
          "status": "ACTIVE",
          "vendor": "Atelier Craft",
          "variants": [
            {
              "id": "gid://shopify/ProductVariant/9001001",
              "price": "220.00",
              "inventoryQuantity": 35,
              "inventoryItemId": "gid://shopify/InventoryItem/7001001"
            }
          ]
        }
      ],
      "pageInfo": {
        "hasNextPage": false,
        "hasPreviousPage": false,
        "startCursor": "...",
        "endCursor": "..."
      }
    }
    ```

- **`GET /api/products/:id`**
  - Retrieves a specific product by its numeric ID or Shopify GID.

- **`POST /api/products`**
  - Creates a new product, setting attributes, tags, vendor, and initial inventory.
  - **Request Body:**
    ```json
    {
      "title": "Minimalist Oxford Shirt",
      "description": "100% organic cotton tailored button-down.",
      "vendor": "Studio Tailors",
      "productType": "Apparel",
      "status": "ACTIVE",
      "tags": ["oxford", "cotton", "shirt"],
      "initialInventory": {
        "quantity": 25
      }
    }
    ```

- **`PUT /api/products/:id`**
  - Updates supported product fields, variant pricing, and inventory quantities.
  - **Request Body:**
    ```json
    {
      "title": "Updated Product Title",
      "status": "ACTIVE",
      "variants": [
        {
          "id": "gid://shopify/ProductVariant/9001001",
          "price": "235.00",
          "compareAtPrice": "275.00"
        }
      ],
      "inventory": {
        "inventoryItemId": "gid://shopify/InventoryItem/7001001",
        "quantity": 50,
        "reason": "correction"
      }
    }
    ```

### Webhooks & Ingestion
- **`POST /api/webhooks/products-update`**
  - Ingests Shopify webhook notifications for `products/update`.
  - Verifies HMAC SHA-256 signature using `X-Shopify-Hmac-Sha256` against the raw request body.
  - Rejects unsigned or tampered requests with `401 Unauthorized`.
  - Deduplicates events using `X-Shopify-Webhook-Id` to prevent duplicate business processing.
  - Acknowledges with `200 OK` within Shopify's 5-second timeout window.

- **`GET /api/webhooks/events`**
  - Lists recorded webhook deliveries and normalized audit events.

---

## 4. Setup & Installation Instructions

### Prerequisites
- Node.js >= 18 (Node 22 recommended)
- Shopify Development Store & Custom App with access token

### 1. Installation
```bash
git clone https://github.com/pandafinix/shopify-theme-assignment.git
cd shopify-theme-assignment/shopify-backend-assignment
npm install
```

### 2. Configuration
Copy the sample environment file:
```bash
cp .env.example .env
```
Populate the values in `.env`:
```ini
PORT=4000
SHOPIFY_SHOP_DOMAIN=your-store.myshopify.com
SHOPIFY_ADMIN_ACCESS_TOKEN=shpat_xxxxxxxxxxxxxxxxxxxxxxxxxxxx
SHOPIFY_API_VERSION=2025-01
SHOPIFY_WEBHOOK_SECRET=your_app_webhook_signing_secret
```

*Note:* If left blank or unconfigured, the application runs in self-contained simulation mode, allowing all tests and endpoints to respond with mock Shopify data.

### 3. Running the Server
```bash
npm start
```
The server will bind to `http://0.0.0.0:4000`.

### 4. Running the Automated Tests
```bash
npm test
```
Executes the test suite covering:
- Health check & schema validation
- Product listing, cursor pagination & status filtering
- Product creation & payload validation
- Product updates including variant pricing and inventory adjustments
- Webhook HMAC SHA-256 verification (valid, invalid, missing)
- Webhook idempotency and deduplication

---

## 5. Shopify Platform Inventory Deep Dive

Shopify's GraphQL API version `2024-10` and `2025-01` strictly mandates the separation of catalog metadata from stock allocations:
1. `ProductVariant` represents a commercial SKU, its price, and barcode.
2. `InventoryItem` represents the physical item and tracking state (`tracked: true`).
3. `InventoryLevel` associates an `InventoryItem` with a `Location`.

**Why direct variant quantity edits fail:**  
Directly writing `inventoryQuantity` on `productVariantUpdate` is deprecated and prohibited in modern API versions. Instead, we use:
```graphql
mutation inventorySetQuantities($input: InventorySetQuantitiesInput!) {
  inventorySetQuantities(input: $input) {
    inventoryAdjustmentGroup {
      id
      changes {
        name
        delta
        quantityAfterChange
        location { id }
      }
    }
    userErrors { field message }
  }
}
```
This guarantees accurate stock counts across multi-location warehouses and audit trails within Shopify Admin.
