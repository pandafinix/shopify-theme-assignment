# Shopify Theme & Frontend Assignment (Part 1)
**Repository:** `pandafinix/shopify-theme-assignment`  
**Candidate Implementation:** Reusable Multipurpose Listing Section  
**Technologies:** HTML5, CSS3, Vanilla JavaScript (ES6+), Shopify Liquid, Shopify Theme Architecture (OS 2.0).

---

## 1. Overview & Architecture

This repository contains the complete implementation of **Part 1: Shopify Theme Development & Frontend Expertise**. It delivers a high-performance, responsive, accessible, and multipurpose listing section (`multipurpose-listing.liquid`) capable of dynamically rendering:
1. **Products** (Product image, title, price, compare-at price, sale/sold-out badges, custom metafield badges & material attributes, product link).
2. **Collections** (Collection featured image, title, description excerpt, product item count badge, custom collection tagline metafield, view collection link).
3. **Blog Articles** (Featured article media, article title, formatted publication date, author attribution, excerpt, category tag, read link).
4. **Pages** (Page title, featured image or icon fallback, information badge, content excerpt, learn more link).

### Directory Structure
```
shopify-theme-assignment/
├── assets/
│   ├── multipurpose-listing.css    # Scoped responsive styles & CSS custom properties
│   └── multipurpose-listing.js     # Multi-instance slider controller (Vanilla JS)
├── config/
│   └── settings_schema.json        # Theme settings configuration
├── layout/
│   └── theme.liquid                # Base layout harness
├── locales/
│   └── en.default.json             # Localization strings
├── sections/
│   └── multipurpose-listing.liquid # Main section Liquid file + full JSON schema
├── snippets/
│   ├── card-product.liquid         # Product card markup & metafield display
│   ├── card-collection.liquid      # Collection card markup & product count
│   ├── card-article.liquid         # Blog article card markup & excerpt
│   ├── card-page.liquid            # Page card markup & excerpt
│   └── icon-arrow.liquid           # Scalable SVG navigation arrow icons
├── templates/
│   └── index.json                  # Sample OS 2.0 template showing all 4 content types
├── preview/
│   ├── index.html                  # Standalone interactive browser preview
│   └── preview-server.js           # Preview server (Node.js http)
├── test/
│   └── validate-liquid.js          # Automated schema and snippet validation
├── package.json
└── README.md                       # Comprehensive documentation
```

---

## 2. Key Features & Implementation Details

### A. Dynamic Content Rendering & Graceful Fallbacks
- Content type is selected via the Shopify Theme Editor dropdown: `products`, `collections`, `articles`, or `pages`.
- Content is fetched dynamically using native Liquid filters and resource pickers (`collection`, `product_list`, `collection_list`, `blog`, `page_list`). No hardcoded content.
- Graceful empty states/placeholders are included so the section renders clean sample cards when added to a store without pre-assigned content.

### B. Responsive Slider & Grid Modes
- **Slider Mode (`enable_slider = true`):**
  - Smooth horizontal scrolling using native CSS Scroll Snap (`scroll-snap-type: x mandatory`).
  - Mobile swipe support (`-webkit-overflow-scrolling: touch`) with zero page-level horizontal overflow (`overflow-x: clip` on section, `overflow-x: auto` on track).
  - Previous and Next navigation arrows with real-time disabled state updates at list boundaries.
- **Grid Mode (`enable_slider = false`):**
  - Adapts to CSS Grid with configurable column counts.
- **Configurable Breakpoints:**
  - Desktop: 2, 3, 4, or 5 cards per row.
  - Mobile: 1, 1.25 (peeking next card), 1.5, or 2 cards per view.
  - Card spacing: 8px to 32px.

### C. Multi-Instance Safe Vanilla JavaScript
- Written in pure Vanilla JavaScript without external dependencies (no jQuery, Swiper, or Slick).
- Scoped strictly to the section instance using container datasets (`data-mpl-section-id`) and instance maps (`mplInstances = new Map()`), ensuring multiple instances can coexist on the same page without selector collisions or duplicate event listeners.
- Integrated with Shopify Theme Editor lifecycle events (`shopify:section:load`, `shopify:section:unload`, `shopify:section:select`).

### D. Accessibility & Semantic HTML (WCAG AA Compliant)
- Semantic tags (`<section>`, `<article>`, `<button>`, `<time>`).
- ARIA attributes: `role="region"`, `role="group"`, `aria-roledescription="slide"`, `aria-label`, `aria-disabled="true"`.
- Keyboard operable: Arrow keys (Left / Right) inside the track, Enter/Space on navigation buttons, visible `:focus-visible` rings.
- Meaningful `alt` text for images and visually hidden text for price comparisons (`visually-hidden`).

---

## 3. Shopify Admin & Metafield Configuration (Section 1.2)

### A. Product Metafield Definition & Setup
1. **Definition Name:** `Highlight Badge`
   - **Namespace & Key:** `custom.badge`
   - **Type:** Single line text (`single_line_text_field`)
   - **Admin Location:** *Settings > Custom data > Products > Add definition*
   - **Purpose:** Highlights special promotional messaging (e.g., "Eco-Friendly", "New Arrival", "Best Seller") directly on the product card.
2. **Definition Name:** `Material Composition`
   - **Namespace & Key:** `custom.material`
   - **Type:** Single line text (`single_line_text_field`)
   - **Admin Location:** *Settings > Custom data > Products > Add definition*
   - **Purpose:** Displays key product material details (e.g., "100% Extrafine Merino Wool", "Italian Vachetta Leather").

### B. Collection Metafield Definition & Setup
1. **Definition Name:** `Collection Tagline`
   - **Namespace & Key:** `custom.tagline`
   - **Type:** Single line text (`single_line_text_field`)
   - **Admin Location:** *Settings > Custom data > Collections > Add definition*
   - **Purpose:** Displays a short editorial subtitle above the collection title on collection cards (e.g., "Winter Readiness", "Artisan Soles").

### C. Dynamic Sources in Theme Editor
- Shopify Online Store 2.0 allows merchants to bind settings to dynamic sources using the database icon in the Theme Editor.
- In `multipurpose-listing.liquid`, heading and subheading settings support dynamic source binding, allowing merchants to pull headings directly from metaobjects or collection descriptions.

### D. Template JSON Integration
- In Shopify OS 2.0, templates are defined as JSON structures (e.g. `templates/index.json` or `templates/collection.json`).
- The section is declared under the `sections` object by referencing its file handle:
  ```json
  "sections": {
    "featured_products": {
      "type": "multipurpose-listing",
      "settings": {
        "content_type": "products",
        "heading": "Trending Products",
        "enable_slider": true,
        "columns_desktop": 4,
        "columns_mobile": "1.25"
      }
    }
  }
  ```
- Adding `"presets"` in `multipurpose-listing.liquid` makes the section discoverable in the Theme Editor's "+ Add section" drawer across all compatible JSON templates (index, product, collection, page, blog).

### E. Handling Unavailable / Unpublished Content
- **Products:** Liquid checks `product.available`. If a product variant is out of stock, a "Sold out" badge is rendered instead of breaking the layout. Unpublished products or draft products are automatically excluded by Shopify's storefront Liquid runtime.
- **Missing Images:** When a product, collection, or article lacks an image, the snippet renders a responsive SVG fallback placeholder (`mpl-card__image-placeholder`) maintaining identical aspect ratios (`1:1` or `4:3`) so the grid row remains perfectly aligned.
- **Empty Resources:** If a merchant adds the section without selecting a collection or blog, an onboarding fallback displays elegant preview cards rather than an empty, broken container.

### F. Image Optimization & Storefront Performance
- **Modern Responsive Tags:** Utilizes Shopify Liquid's `image_url` filter with explicit `widths: '240, 360, 480, 600'` and `sizes` media queries:
  ```liquid
  {{ product.featured_media | image_url: width: 600 | image_tag:
    loading: 'lazy',
    decoding: 'async',
    widths: '240, 360, 480, 600',
    sizes: '(min-width: 990px) 25vw, (min-width: 750px) 33vw, 50vw',
    alt: product.title | escape,
    class: 'mpl-card__image'
  }}
  ```
- **Performance Benefits:**
  - `loading="lazy"` defers non-critical offscreen images.
  - `decoding="async"` prevents main thread blocking.
  - Native Shopify CDN WebP/AVIF generation delivers minimal payload sizes.
  - Strict CSS aspect ratios (`aspect-ratio: 1 / 1` and `4 / 3`) eliminate Cumulative Layout Shift (CLS).

---

## 4. Verification & Testing

### Running the automated validation
```bash
npm test
```
Validates that:
- Section schema JSON is valid and conforms to Shopify specification.
- All 5 required snippets exist and are referenced correctly.
- All assets (CSS/JS) exist.
- `templates/index.json` is valid JSON and declares all 4 content types.

### Running the Live Browser Preview
```bash
npm start
```
Starts the local preview server at `http://0.0.0.0:3000/`.  
Open `http://localhost:3000/preview/index.html` to interactively test:
- All 4 content types (Products, Collections, Blog Articles, Pages).
- Slider navigation arrows with disabled state logic.
- Mobile touch swipe simulation.
- Keyboard navigation (Left and Right arrow keys).
