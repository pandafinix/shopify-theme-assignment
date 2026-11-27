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

1. **Valid Shopify OS 2.0 Page Selection (`page_item` blocks + `link_list` fallback):**
   - Shopify's section schema supports `product_list`, `collection_list`, and `article_list`, **not** a `page_list` setting type (verified against `Shopify/theme-tools` `Setting.Type`).
   - Rather than using an invalid schema type, the section supports **repeatable `page_item` blocks** (each pairing a native `page` picker with an optional `image_picker` and optional `excerpt` override) plus a `link_list` navigation menu fallback (`page_menu`).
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

### A. Metafield Definitions

Create these definitions under **Shopify Admin → Settings → Custom data**:

| Resource | Name | Namespace & Key | Type | Purpose & Liquid Usage |
| :--- | :--- | :--- | :--- | :--- |
| **Products** | Highlight Badge | `custom.badge` | `single_line_text_field` | Optional card badge (e.g., `Bestseller`, `Organic`). Read via `product.metafields.custom.badge.value \| escape`. |
| **Products** | Material Composition | `custom.material` | `single_line_text_field` | Optional material note (e.g., `100% Extrafine Merino`). Read via `product.metafields.custom.material.value \| escape`. |
| **Collections** | Collection Tagline | `custom.tagline` | `single_line_text_field` | Short editorial eyebrow above the collection title (e.g., `Cold-weather essentials`). Read via `collection.metafields.custom.tagline.value \| escape`. |
| **Pages** *(optional)* | Featured Image | `custom.featured_image` | `file_reference` (Image) | Allows native Pages (which lack `page.image`) to display a card image via `page.metafields.custom.featured_image.value`. |

**Test Store Population Steps:**
1. Define `custom.badge` and `custom.material` under **Custom data → Products**, and populate values on at least 2 test products (leave 1 blank to verify graceful omission).
2. Define `custom.tagline` under **Custom data → Collections** and populate it on test collections.
3. Optionally define `custom.featured_image` under **Custom data → Pages** (or upload an image directly on a `Page Card` block in the Theme Editor).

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

### Run Automated Tests
```bash
npm test
```
Tests verify:
- Valid Shopify OS 2.0 schema JSON & strictly supported setting types.
- No duplicate `#shopify-section-*` IDs and integer grid columns on mobile.
- All snippet references and `locales/en.default.json` translation keys resolve.
- Metafield `.value` unwrapping, HTML escaping, and lazy/responsive image attributes.
- Strict `.mpl-section` CSS scoping and `overflow-x: clip`.
- Real JS execution in an isolated DOM sandbox: idempotent loading, multi-instance isolation, prev/next disabled boundaries, keyboard navigation (`ArrowLeft`, `ArrowRight`, `Home`, `End`), and `AbortController` / `ResizeObserver` teardown.
- Live HTTP preview server response & path-traversal protection.

### Run Interactive Browser Preview
```bash
npm start
# Open http://localhost:3000/preview/index.html
```
The preview renders **5 independent section instances** on one page (Products slider, Collections slider, Blog Articles slider, Pages grid, and a second dark-themed Products slider) with viewport switching (Desktop / Tablet /Mobile 390px) and live horizontal-overflow verification.

---

## 5. Known Limitations (Part 1)
- **Local Preview vs. Live Shopify Liquid Engine:** `preview/index.html` faithfully reproduces the DOM output of `sections/multipurpose-listing.liquid` and loads the exact `assets/multipurpose-listing.css` and `assets/multipurpose-listing.js`, because Node.js cannot natively execute Shopify's proprietary Liquid tags (`image_url`, `image_tag`, `routes`, `collections`). Final end-to-end verification in a Shopify development store (`shopify theme dev` / Theme Editor) should be performed when uploading the theme.
- **Native Page Images:** Shopify's `Page` resource has no built-in featured image field; images on Page cards rely either on the `Page Card` block's `image_picker` or the optional `custom.featured_image` metafield definition.
