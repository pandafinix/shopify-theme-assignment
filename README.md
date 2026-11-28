# Shopify Technical Assignment — Part 1: Reusable Multipurpose Listing Theme Section

**Repository:** `pandafinix/shopify-theme-assignment`  
**Scope:** Shopify Online Store 2.0 Theme Section (`sections/multipurpose-listing.liquid`), modular card snippets, scoped CSS, multi-instance Vanilla JS Web Component, interactive browser preview, and automated validation tests.  
*(Backend Parts 2 & 3 live self-contained inside `shopify-backend-assignment/`.)*

---

## 1. Architecture & File Structure

```text
shopify-theme-assignment/
├── assets/
│   ├── multipurpose-listing.css    # Scoped styles (.mpl-section) + Grid & Scroll-Snap Slider
│   └── multipurpose-listing.js     # Idempotent <mpl-listing> Custom Element (Vanilla JS)
├── config/
│   └── settings_schema.json        # Theme metadata and default accent settings
├── layout/
│   └── theme.liquid                # Minimal OS 2.0 layout harness with skip-to-content link
├── locales/
│   └── en.default.json             # Localization & accessibility labels
├── sections/
│   └── multipurpose-listing.liquid # Reusable OS 2.0 section + validated JSON schema
├── snippets/
│   ├── card-product.liquid         # Product card (price, compare-at, sale/sold-out, metafields)
│   ├── card-collection.liquid      # Collection card (image fallback, count, tagline metafield)
│   ├── card-article.liquid         # Blog article card (date, author, tag, excerpt)
│   ├── card-page.liquid            # Page card (block/metafield image, icon fallback, excerpt)
│   └── icon-arrow.liquid           # Accessible inline SVG arrow icons
├── templates/
│   └── index.json                  # OS 2.0 JSON template demonstrating all 4 content types
├── preview/
│   ├── index.html                  # Offline interactive preview with 5 live section instances
│   └── preview-server.js           # Hardened static preview server (0.0.0.0:3000)
├── test/
│   └── part1.test.js               # Node test suite (schema, Liquid, CSS scoping, JS DOM, HTTP)
└── package.json
```

---

## 2. Key Technical Decisions & Trade-offs

1. **Valid Shopify OS 2.0 Page & Article Selection (`article_list`, `page_item` blocks + `link_list` fallback):**
   - Verified directly against Shopify's official schema specification (`@shopify/theme-check-docs-updater/data/setting.json`, `properties.type.enum` lines 8–44, and `Shopify/theme-tools` `packages/theme-check-common/src/types/schemas/setting.ts`):
     - `product_list`, `collection_list`, and `article_list` are officially supported resource-list setting types (`setting.json` lines 10, 14, 33, 209–215).
     - `page_list` does **not** exist in Shopify section schemas (only singular `page` is valid).
   - Therefore, Pages use **repeatable `page_item` blocks** (each pairing a native `page` picker with optional `image_picker` and `excerpt` overrides) plus a `link_list` navigation menu fallback (`page_menu`).
2. **Idempotent Web Component (`<mpl-listing>`) instead of global DOM queries:**
   - Wrapping JS inside an IIFE with `customElements.get('mpl-listing')` guarantees multiple section instances (or duplicate `<script>` tags) never throw redeclaration errors.
   - Each `<mpl-listing>` instance queries strictly within `this`, binds listeners with its own `AbortController`, observes container resizes with `ResizeObserver`, and cleans up completely in `disconnectedCallback()` and on Shopify Theme Editor events (`shopify:section:load`, `select`, `reorder`).
3. **Separate Integer Mobile Columns for Grid Mode:**
   - Slider mode uses `--mpl-slider-columns-mobile` (supporting fractional peeking values `1.25` and `1.5`), whereas Grid mode computes an integer `--mpl-grid-columns-mobile` (`1` or `2`) so `grid-template-columns: repeat(...)` is always valid CSS.
4. **No Duplicate `#shopify-section-{{ section.id }}` ID:**
   - Because `"tag": "section"` causes Shopify to emit `<section id="shopify-section-{{ section.id }}">`, the inner container uses `id="mpl-section-{{ section.id }}"` to maintain valid HTML and clean CSS custom-property scoping.
5. **Accessible Single-Tab-Stop Card Pattern:**
   - Each `<article class="mpl-card">` exposes a single semantic primary link inside `<h3>` stretched across the card via CSS `::after`, avoiding duplicate link tab stops while preserving meaningful image `alt` text and `:focus-within` outlines.

---

## 3. Shopify Admin & Theme Configuration (Section 1.2)

### A. Verbatim Step-by-Step Metafield Definitions (Shopify Admin)

Follow these exact steps in your Shopify Development Store Admin:

#### 1. Product Metafield — Highlight Badge (`custom.badge`)
1. Open **Shopify Admin → Settings → Custom data → Products → Add definition**.
2. **Name:** `Highlight Badge`
3. **Namespace and key:** `custom.badge` *(verify auto-filled key matches `custom.badge`)*
4. **Description:** `Optional short promotional badge rendered on product cards.`
5. **Select type:** **Single line text** (`single_line_text_field`) → **One value**.
6. **Access:** Ensure **Storefronts** (Storefront API / Liquid access) is **checked/enabled**.
7. Click **Save**.
8. Populate on a test product: Go to **Products → [Test Product] → Metafields → Highlight Badge**, enter e.g. `Bestseller`, and click **Save**.

#### 2. Product Metafield — Material Composition (`custom.material`)
1. Open **Shopify Admin → Settings → Custom data → Products → Add definition**.
2. **Name:** `Material Composition`
3. **Namespace and key:** `custom.material`
4. **Description:** `Optional primary fabric or material shown beneath product title.`
5. **Select type:** **Single line text** (`single_line_text_field`) → **One value**.
6. **Access:** Ensure **Storefronts** is **enabled**, then click **Save**.
7. Populate on a test product: Go to **Products → [Test Product] → Metafields → Material Composition**, enter e.g. `100% Extrafine Merino`, and click **Save** (leave at least one other product blank to demonstrate graceful omission).

#### 3. Collection Metafield — Collection Tagline (`custom.tagline`)
1. Open **Shopify Admin → Settings → Custom data → Collections → Add definition**.
2. **Name:** `Collection Tagline`
3. **Namespace and key:** `custom.tagline`
4. **Description:** `Short editorial eyebrow rendered above the collection title.`
5. **Select type:** **Single line text** (`single_line_text_field`) → **One value**.
6. **Access:** Ensure **Storefronts** is **enabled**, then click **Save**.
7. Populate on a test collection: Go to **Products → Collections → [Test Collection] → Metafields → Collection Tagline**, enter e.g. `Cold-weather essentials`, and click **Save**.

#### 4. Page Metafield *(Optional)* — Featured Image (`custom.featured_image`)
1. Open **Shopify Admin → Settings → Custom data → Pages → Add definition**.
2. **Name:** `Featured Image`
3. **Namespace and key:** `custom.featured_image`
4. **Description:** `Optional card image for native Shopify Pages (which have no built-in image field).`
5. **Select type:** **File** (`file_reference`) → **One file** → under **Validation**, restrict to **Accept specific file types: Images**.
6. **Access:** Ensure **Storefronts** is **enabled**, then click **Save**.
7. Populate on a test page: Go to **Online Store → Pages → [Test Page] → Metafields → Featured Image**, upload an image with alt text, and click **Save** (alternatively, attach an image directly via the `Page Card` block's **Optional Featured Image** setting in the Theme Editor).

### B. Dynamic Sources in the Theme Editor
- Settings of type `text` (`heading`, `subheading`, `cta_text`), `url` (`cta_url`), and `color` support Shopify Online Store 2.0 **Dynamic Sources** (the database icon next to each field in the Theme Editor).
- On a Collection or Product template (e.g., `templates/collection.json` or `templates/product.json`), a merchant can bind `heading` to the template's main resource (`Collection.title` or a custom metafield) so one section configuration adapts dynamically per page.

### C. Template Eligibility & Template JSON Structure
- `sections/multipurpose-listing.liquid` declares `"disabled_on": { "groups": ["header", "footer"] }` and four `"presets"`, making it selectable via **Add section** across `index`, `product`, `collection`, `page`, `blog`, `article`, and `search` JSON templates.
- In OS 2.0 JSON templates (see `templates/index.json`), each section entry specifies `"type": "multipurpose-listing"`, `"settings": { ... }`, optional `"blocks"`, and is ordered via the top-level `"order"` array.

### D. Handling Unavailable, Unpublished & Non-Renderable Content
- **Unpublished / Draft / Removed Items:** Shopify's Liquid storefront runtime omits unpublished/draft resources from collections and blogs and resolves deleted picker references to `blank`. Every loop in `sections/multipurpose-listing.liquid` explicitly checks `!= blank` and `.url != blank` (plus `article.published_at != blank` for articles) *before* incrementing `rendered_count` or rendering a card.
- **Sold-Out Products:** `product.available == false` renders a localized `Sold out` badge while still showing the product title and price cleanly.
- **Missing Images:** Every card snippet renders a fixed-aspect-ratio SVG placeholder (`1:1` for products, `4:3` for collections, articles, and pages) so missing media never causes layout collapse or cumulative layout shift (CLS).
- **Empty Sections:** In the Theme Editor (`request.design_mode == true`), onboarding cards and a prompt guide the merchant. On the live storefront (`request.design_mode == false`), an unconfigured/empty section renders nothing rather than exposing fake placeholder products to shoppers.

### E. Image Optimization, Performance & Maintainability
- **Responsive `srcset` & `sizes`:** All card images use `image_url: width: 800 | image_tag: widths: '240, 360, 480, 600, 800'` with `sizes` computed dynamically from `columns_desktop` and `columns_mobile` so browsers fetch appropriately sized WebP/AVIF assets from Shopify's CDN.
- **Lazy Loading & Async Decoding:** Every card image sets `loading: 'lazy'` and `decoding: 'async'`, keeping initial LCP budget free for above-the-fold hero media.
- **Zero CLS & Zero Horizontal Overflow:** Fixed `aspect-ratio` media containers prevent vertical layout shifts during hydration, while `overflow-x: clip` on `.mpl-section` and `minmax(0, 1fr)` grid tracks eliminate page-level horizontal overflow.
- **Maintainability:** Presentation (`snippets/card-*.liquid`), layout tokens (`sections/multipurpose-listing.liquid`), styling (`assets/multipurpose-listing.css`), and slider behavior (`assets/multipurpose-listing.js`) are decoupled with zero third-party JS/CSS dependencies.

---

## 4. Setup, Testing & Preview

### Run Official Shopify Theme Check Linter
```bash
npm run lint:theme
```

### Run Automated Tests
```bash
npm test
```
Tests verify:
- Official Shopify `@shopify/theme-check-node` linter reports **0 offenses** across all Liquid, schema, snippet, locale, and JSON files.
- Schema setting types match Shopify's authoritative `@shopify/theme-check-docs-updater/data/setting.json` enum.
- No duplicate `#shopify-section-*` IDs and integer grid columns on mobile.
- All snippet references and `locales/en.default.json` translation keys resolve.
- Metafield `.value` unwrapping, HTML escaping, and lazy/responsive image attributes.
- Strict `.mpl-section` CSS scoping and `overflow-x: clip`.
- Real JS runtime execution inside `jsdom` with two `<mpl-listing>` instances: idempotent script loading, independent prev/next scrolling, disabled states at start and end boundaries, keyboard navigation (`ArrowLeft`, `ArrowRight`, `Home`, `End`), and `AbortController` / `ResizeObserver` teardown without duplicate listeners.
- Live HTTP preview server response & path-traversal protection.

---

## 5. Shopify Development Store Screenshot Checklist (For Submission)

Capture these screenshots directly from your live Shopify Development Store (`Online Store → Themes → Customize` & storefront preview) for final submission:

1. **Theme Editor Settings Panel:** Open a `Multipurpose Listing` section showing the `Content Type` dropdown (`Products`, `Collections`, `Blog Articles`, `Pages`), heading/CTA fields, and layout/color controls.
2. **Products Content Type:** Storefront desktop view showing product image, title, regular & compare-at sale price, sold-out/metafield badge (`custom.badge`), and material (`custom.material`).
3. **Collections Content Type:** Storefront desktop view showing collection image, product count badge, `custom.tagline` metafield, title, and description excerpt.
4. **Blog Articles Content Type:** Storefront desktop view showing article image, tag badge, formatted published date, author, title, and excerpt.
5. **Pages Content Type (Blocks/Metafield):** Storefront desktop view showing `Page Card` items (both with featured image via `image_picker`/`custom.featured_image` and icon placeholder fallback).
6. **Desktop vs. Mobile Widths:** Side-by-side or paired desktop (`>= 1100px`, e.g., 4 columns) and mobile (`~390px`, `1.25` peek swipe with zero horizontal page scrollbar).
7. **Arrow Enabled / Disabled States:** Two captures of the slider controls: (a) at scroll start (`Prev` disabled, `Next` enabled), and (b) scrolled to the end (`Prev` enabled, `Next` disabled).
8. **Two Instances on One Page:** Storefront view showing two `Multipurpose Listing` sections stacked on the same page with independent colors/column settings and independent slider positions.
9. **Missing-Image & Dynamic-Source Fallback:** Storefront capture showing a product/collection/article without a featured image rendering the aspect-ratio SVG placeholder cleanly, plus a screenshot of the Theme Editor Dynamic Source picker bound to a heading/setting.

### Run Interactive Browser Preview
```bash
npm start
# Open http://localhost:3000/preview/index.html
```
The preview renders **5 independent section instances** on one page (Products slider, Collections slider, Blog Articles slider, Pages grid, and a second dark-themed Products slider) with viewport switching (Desktop / Tablet /Mobile 390px) and live horizontal-overflow verification.

---

## 6. Known Limitations (Part 1)
- **Local Preview vs. Live Shopify Liquid Engine:** `preview/index.html` faithfully reproduces the DOM output of `sections/multipurpose-listing.liquid` and loads the exact `assets/multipurpose-listing.css` and `assets/multipurpose-listing.js`, because Node.js cannot natively execute Shopify's proprietary Liquid tags (`image_url`, `image_tag`, `routes`, `collections`). Final end-to-end verification in a Shopify development store (`shopify theme dev` / Theme Editor) should be performed when uploading the theme.
- **Native Page Images:** Shopify's `Page` resource has no built-in featured image field; images on Page cards rely either on the `Page Card` block's `image_picker` or the optional `custom.featured_image` metafield definition.

---

## 7. Parts 2 & 3 — Backend & Centralized Master Logs (`shopify-backend-assignment/`)
All Part 2 (Product & Inventory GraphQL `2026-10` REST API + raw-body HMAC webhook) and Part 3 (Multi-Store Centralized Master Logs MVP, `AES-256-GCM` secret encryption, tenant-scoped `X-Store-Key` / `X-Master-Admin-Key` auth, IST dashboard, CSV export) deliverables live self-contained inside `shopify-backend-assignment/`:
- [`shopify-backend-assignment/README.md`](./shopify-backend-assignment/README.md) — API endpoints, `getToken()` 24h refresh helper, Postman collection, live demo script, redacted sample payloads, and live smoke-test checklist.
- [`shopify-backend-assignment/ARCHITECTURE-AND-WALKTHROUGH.md`](./shopify-backend-assignment/ARCHITECTURE-AND-WALKTHROUGH.md) — Mermaid architecture diagrams, Platform-Limitations Coverage Matrix (Section 3.10), and all 7 Section 3.11 Walkthrough Q&A defense answers.


## Demo evidence

### Theme Editor Settings Panel
| Content Source Group | Layout & Controls + Colors Groups |
| :---: | :---: |
| ![Content Source](screenshots/shot1a.png) | ![Layout & Colors](screenshots/shot1b.png) |

### Four Dynamic Content Types
| Products | Collections | Blog Articles | Pages |
| :---: | :---: | :---: | :---: |
| ![Products](screenshots/shot2.png) | ![Collections](screenshots/shot3.png) | ![Blog Articles](screenshots/shot4.png) | ![Pages](screenshots/shot5.png) |

### Responsive Layout, Controls & Multi-Instance Behaviour
| Mobile (~1.25 cards) | Desktop Wide | Arrow States | Two Stacked Instances |
| :---: | :---: | :---: | :---: |
| ![Mobile](screenshots/shot6.png) | ![Desktop](screenshots/shot7.png) | ![Arrows](screenshots/shot8.png) | ![Two instances](screenshots/shot9.png) |

### Verified Storefront Behaviour
- One reusable Liquid section renders Products, Collections, Blog Articles and Pages via the `content_type` setting.
- Compare-at price renders only when present; missing images fall back to fixed-aspect-ratio placeholders.
- Cards link to product / collection / article / page URLs (`/pages/about-us` verified on the storefront).
- `@shopify/theme-check-node` passes with 0 offenses; schema uses valid `article_list`.
- **Draft-preview note:** the unpublished draft-theme preview can 404 on `/pages/*`; links resolve on the published storefront.

### Part 3 demo recording

[Watch the demo video](video/shopify-audit-demo-satyam-jha.mp4) (~2 min, 1080p, silent)
