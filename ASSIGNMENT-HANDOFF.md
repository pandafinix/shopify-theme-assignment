# Shopify Technical Assignment - Master Handoff & Progress Report

**Candidate / Repository:** `pandafinix/shopify-theme-assignment`  
**Current Date:** 2026-11-27  
**Submission Deadline:** 28-11-2026, 10:00 PM IST  

---

## 1. Executive Summary & Verification

### GitHub Access Verification
- Command executed: `gh api /repos/pandafinix/shopify-theme-assignment -q .full_name`
- Result: **`pandafinix/shopify-theme-assignment` (Verified & Authenticated)**
- Branch: `arena/7cca5772-shopify-theme-assignment` & `main`

### Current Status Matrix
| Assessment Component | Status | Deliverables & Location |
| :--- | :--- | :--- |
| **Part 1: Shopify Theme & Frontend** | **COMPLETE & PUSHED** | `sections/multipurpose-listing.liquid`, `snippets/`, `assets/`, `templates/index.json`, `preview/`, merged via PR #1 |
| **Part 2: Backend & Shopify APIs** | **COMPLETE & PUSHED** | `shopify-backend-assignment/` (Express, GraphQL, Webhooks, 14 Passing Tests, Postman Collection), merged via PR #2 |
| **Part 3: Centralized Master Logs** | **READY / BLUEPRINTED** | Architecture & MVP design documented below and ready for implementation |

---

## 2. Part 1 – Shopify Theme & Frontend (Delivered)

### Core Deliverables
1. **`sections/multipurpose-listing.liquid`**:
   - Reusable Shopify section supporting all 4 required content types: **Products**, **Collections**, **Blog Articles**, and **Pages**.
   - Merchant-configurable controls in Shopify Theme Editor:
     - Content type selector (`products`, `collections`, `articles`, `pages`).
     - Resource pickers (`collection`, `product_list`, `collection_list`, `blog`, `page_list`).
     - Slider vs Grid toggle (`enable_slider`).
     - Previous/Next navigation controls (`show_navigation_arrows`).
     - Desktop columns (2, 3, 4, 5) and mobile items per view (1, 1.25, 1.5, 2).
     - Gap spacing (8px to 32px), section background color, card background, accent color, and padding.
     - View All CTA toggle, custom text, and destination URL.
2. **Card Snippets (`snippets/`)**:
   - `card-product.liquid`: Image with `image_url` responsive sizes, title, price, compare-at price, sale badge, sold-out badge, custom metafield badges (`custom.badge`), and material (`custom.material`).
   - `card-collection.liquid`: Featured collection image, title, description excerpt, product count badge, and tagline metafield (`custom.tagline`).
   - `card-article.liquid`: Article image, title, date formatting, author, excerpt, and category tag.
   - `card-page.liquid`: Page title, excerpt, icon placeholder fallback, and link.
   - `icon-arrow.liquid`: Accessible SVG navigation arrows.
3. **Scoped CSS & Vanilla JS (`assets/`)**:
   - `multipurpose-listing.css`: Scoped via custom properties; CSS Scroll Snap (`scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch;`); zero horizontal page overflow (`overflow-x: clip`).
   - `multipurpose-listing.js`: Pure Vanilla JavaScript, multi-instance safe (no global pollution), keyboard navigation (Left/Right arrows), smooth scrolling, dynamic disabled boundary states, and Shopify Theme Editor lifecycle support.
4. **Interactive Browser Preview (`preview/`)**:
   - Standalone live preview (`preview/index.html` + `preview/preview-server.js`) demonstrating all 4 types and responsive behaviors.

### Testing Part 1
```bash
# Automated Liquid schema & snippets validation
npm test

# Run interactive browser preview
npm start
# Open http://localhost:3000/preview/index.html
```

---

## 3. Part 2 – Backend Development & Shopify GraphQL APIs (Delivered)

### Core Deliverables
Located in `/home/user/shopify-theme-assignment/shopify-backend-assignment` (and symlinked at `/home/user/shopify-backend-assignment`):

1. **GraphQL Operations (`src/graphql/`)**:
   - `GET_PRODUCTS_QUERY`: Supports cursor-based pagination (`first`, `after`, `last`, `before`) and status filtering (`status:ACTIVE`, `status:DRAFT`, `status:ARCHIVED`).
   - `GET_PRODUCT_BY_ID_QUERY`: Fetches product with nested variants and inventory items.
   - `PRODUCT_CREATE_MUTATION`: Creates product, attributes, vendor, and tags.
   - `PRODUCT_UPDATE_MUTATION`: Updates product metadata and status.
   - `PRODUCT_VARIANTS_BULK_UPDATE_MUTATION`: Updates variant pricing and compare-at prices.
   - `INVENTORY_SET_QUANTITIES_MUTATION`: Sets inventory levels at explicit locations for specific `InventoryItem` records.
   - `INVENTORY_ADJUST_QUANTITIES_MUTATION`: Adjusts quantities by delta (+/-).
2. **API Endpoints (`src/routes/`)**:
   - `GET /health`: Health status & target Shopify API version (`2025-01`).
   - `GET /api/products`: Cursor-paginated listing with status filter.
   - `GET /api/products/:id`: Specific product detail.
   - `POST /api/products`: Product creation with payload validation.
   - `PUT /api/products/:id`: Updates fields, variant prices, and coordinates multi-location inventory adjustments.
   - `POST /api/webhooks/products-update`: Authenticated webhook receiver with raw-body HMAC SHA-256 verification and 24-hour idempotency protection.
   - `GET /api/webhooks/events`: Audit log of ingested webhook events.
3. **Security, Idempotency & Rate Limiting**:
   - Raw-body buffer preservation in `src/app.js` for constant-time HMAC check (`crypto.timingSafeEqual`).
   - Duplicate prevention via `X-Shopify-Webhook-Id` cache in `src/services/webhookService.js`.
   - Exponential backoff retry handler for HTTP 429 and GraphQL `THROTTLED` execution cost errors.
   - Zero credentials in source control; `.env.example` provided.
4. **Postman Collection & Automated Tests**:
   - `postman/shopify-backend-assignment.postman_collection.json`: Complete collection of all endpoints.
   - `tests/`: 14 automated tests passing 100% via Node.js native test runner.

### Testing Part 2
```bash
cd shopify-backend-assignment
npm test
```
*Test Output: 14 passing tests (0 failures).*

---

## 4. Part 3 – Centralized Master Logs MVP & Architecture Walkthrough (Plan & Blueprint)

### System Design & Data Flow
1. **Multi-Store Ingestion**:
   - Endpoint: `POST /api/stores/connect` accepts store domain, offline access token, and registers webhook subscriptions (`products/update`, `collections/update`, `discounts/create`, etc.).
   - Webhook Ingestion: `POST /api/webhooks/shopify` verifies HMAC per store secret and enqueues to processing pipeline.
2. **Normalization & Audit Model**:
   - Table `stores`: `id`, `store_name`, `shop_domain`, `connected_at`.
   - Table `activities`: `id`, `store_id`, `source_event_id`, `resource_type`, `resource_id`, `resource_name`, `action`, `actor_id`, `actor_name`, `actor_type`, `source`, `changed_fields`, `previous_values`, `updated_values`, `event_timestamp_utc`, `received_at_utc`.
3. **Platform Limitations & Actor Attribution**:
   - Webhooks rarely expose the individual staff user ID who clicked "Save" in Shopify Admin.
   - Our system flags `actor_name: "Unknown / Not supplied by Shopify Webhook"` or queries the GraphQL `events` API where available, explicitly distinguishing human staff from app integrations.
4. **IST Display**:
   - All database timestamps stored in ISO 8601 UTC and converted to `Asia/Kolkata` (IST) on API response and dashboard view.

---

## 5. Quick Command Reference

```bash
# Verify GitHub repo access
gh api /repos/pandafinix/shopify-theme-assignment -q .full_name

# Check latest commits on main
git log origin/main -n 5 --oneline

# Run Part 1 preview server
npm start

# Run Part 2 backend tests
cd shopify-backend-assignment && npm test

# Start Part 2 backend server
cd shopify-backend-assignment && npm start
```
