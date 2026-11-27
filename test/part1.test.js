const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

const VALID_SHOPIFY_SETTING_TYPES = new Set([
  'article', 'blog', 'collection', 'page', 'product',
  'collection_list', 'product_list', 'article_list', 'metaobject_list',
  'text', 'textarea', 'richtext', 'inline_richtext', 'html', 'url', 'text_alignment',
  'number', 'range', 'checkbox', 'radio', 'select',
  'color', 'color_background', 'color_scheme', 'color_scheme_group', 'color_palette',
  'image_picker', 'video', 'video_url',
  'font_picker', 'link_list', 'liquid', 'metaobject',
  'header', 'paragraph'
]);

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function getNestedKey(obj, dottedKey) {
  return dottedKey.split('.').reduce((acc, part) => (acc && part in acc ? acc[part] : undefined), obj);
}

test('Section schema is valid JSON and uses only supported Shopify OS 2.0 setting types', () => {
  const liquid = read('sections/multipurpose-listing.liquid');
  const match = liquid.match(/\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/);
  assert.ok(match, 'Section must contain a {% schema %} block');

  const schema = JSON.parse(match[1]);
  assert.equal(schema.tag, 'section');
  assert.ok(Array.isArray(schema.settings) && schema.settings.length >= 18);
  assert.ok(Array.isArray(schema.presets) && schema.presets.length === 4);
  assert.ok(Array.isArray(schema.blocks) && schema.blocks.some((b) => b.type === 'page_item'));
  assert.ok(schema.disabled_on && Array.isArray(schema.disabled_on.groups));

  // Verify every setting type (including block settings) is officially supported by Shopify
  for (const setting of schema.settings) {
    assert.ok(
      VALID_SHOPIFY_SETTING_TYPES.has(setting.type),
      `Unsupported Shopify setting type "${setting.type}" on setting "${setting.id}"`
    );
  }
  for (const block of schema.blocks) {
    for (const setting of block.settings || []) {
      assert.ok(
        VALID_SHOPIFY_SETTING_TYPES.has(setting.type),
        `Unsupported Shopify block setting type "${setting.type}"`
      );
    }
  }

  // Required content types in content_type select
  const contentType = schema.settings.find((s) => s.id === 'content_type');
  assert.ok(contentType);
  assert.deepEqual(
    contentType.options.map((o) => o.value),
    ['products', 'collections', 'articles', 'pages']
  );

  // Required merchant controls
  for (const requiredId of [
    'heading', 'subheading', 'items_to_show', 'columns_desktop',
    'columns_mobile', 'card_spacing', 'background_color', 'text_color',
    'cta_text', 'cta_url', 'enable_slider', 'show_navigation_arrows', 'show_view_all'
  ]) {
    assert.ok(schema.settings.some((s) => s.id === requiredId), `Missing setting: ${requiredId}`);
  }
});

test('Section HTML avoids duplicate shopify-section ID and passes integer grid columns', () => {
  const liquid = read('sections/multipurpose-listing.liquid');
  assert.equal(
    /id=["']shopify-section-/.test(liquid),
    false,
    'Section must NOT emit duplicate id="shopify-section-..." inside Shopify wrapper'
  );
  assert.match(liquid, /id="mpl-section-\{\{\s*section_id\s*\}\}"/);
  assert.match(liquid, /--mpl-grid-columns-mobile:\s*\{\{\s*grid_columns_mobile\s*\}\}/);
  assert.match(liquid, /request\.design_mode/);
});

test('All rendered snippets and translation keys exist', () => {
  const locales = JSON.parse(read('locales/en.default.json'));
  const filesToScan = [
    'layout/theme.liquid',
    'sections/multipurpose-listing.liquid',
    'snippets/card-product.liquid',
    'snippets/card-collection.liquid',
    'snippets/card-article.liquid',
    'snippets/card-page.liquid',
    'snippets/icon-arrow.liquid'
  ];

  for (const file of filesToScan) {
    const content = read(file);
    for (const m of content.matchAll(/\{%-?\s*render\s+'([^']+)'/g)) {
      const snippetPath = path.join(ROOT, 'snippets', `${m[1]}.liquid`);
      assert.ok(fs.existsSync(snippetPath), `${file} references missing snippet snippets/${m[1]}.liquid`);
    }
    for (const m of content.matchAll(/'([a-zA-Z0-9_.]+)'\s*\|\s*t\b/g)) {
      const resolved = getNestedKey(locales, m[1]);
      assert.notEqual(resolved, undefined, `${file} references missing locale key "${m[1]}"`);
    }
  }
});

test('Card snippets escape outputs, unwrap metafield .value, and use responsive lazy images', () => {
  for (const snippet of [
    'snippets/card-product.liquid',
    'snippets/card-collection.liquid',
    'snippets/card-article.liquid',
    'snippets/card-page.liquid'
  ]) {
    const content = read(snippet);
    assert.match(content, /image_url:\s*width:\s*800/, `${snippet} must use image_url`);
    assert.match(content, /loading:\s*'lazy'/, `${snippet} must lazy load images`);
    assert.match(content, /decoding:\s*'async'/, `${snippet} must set decoding="async"`);
    assert.match(content, /sizes:\s*img_sizes/, `${snippet} must pass dynamic sizes`);
  }

  const productCard = read('snippets/card-product.liquid');
  assert.match(productCard, /metafields\.custom\.badge/);
  assert.match(productCard, /badge_text \| escape/);
  assert.match(productCard, /material_text \| escape/);

  const collectionCard = read('snippets/card-collection.liquid');
  assert.match(collectionCard, /metafields\.custom\.tagline/);
  assert.match(collectionCard, /tagline_text \| escape/);

  const pageCard = read('snippets/card-page.liquid');
  assert.match(pageCard, /page\.metafields\.custom\.featured_image\.value/);
});

test('Template index.json and config/settings_schema.json are valid and aligned', () => {
  const indexJson = JSON.parse(read('templates/index.json'));
  const settingsSchema = JSON.parse(read('config/settings_schema.json'));
  assert.ok(Array.isArray(settingsSchema) && settingsSchema.length >= 1);
  assert.ok(Array.isArray(indexJson.order) && indexJson.order.length === 4);

  const typesRendered = Object.values(indexJson.sections).map((s) => s.settings.content_type);
  assert.deepEqual(typesRendered.sort(), ['articles', 'collections', 'pages', 'products']);
  assert.ok(indexJson.sections.featured_pages.block_order.length === 4);
});

test('CSS is strictly scoped to .mpl-section, prevents overflow, and avoids fractional repeat()', () => {
  const css = read('assets/multipurpose-listing.css');
  assert.match(css, /overflow-x:\s*clip;/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /grid-template-columns:\s*repeat\(var\(--mpl-grid-columns-mobile/);
  assert.equal(
    /repeat\(var\(--mpl-slider-columns-mobile/.test(css),
    false,
    'Grid mode must never use fractional slider mobile columns inside repeat()'
  );

  // Strip comments and check every CSS rule selector is scoped under .mpl-section
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  let depth = 0;
  while (i < stripped.length) {
    const open = stripped.indexOf('{', i);
    const close = stripped.indexOf('}', i);
    if (open === -1 && close === -1) break;
    if (close !== -1 && (open === -1 || close < open)) {
      depth = Math.max(0, depth - 1);
      i = close + 1;
      continue;
    }
    const header = stripped.slice(i, open).trim();
    if (header.startsWith('@')) {
      depth += 1;
      i = open + 1;
      continue;
    }
    // Only inspect selector headers (when at top-level or directly inside @media)
    const blockEnd = stripped.indexOf('}', open + 1);
    if (header) {
      for (const part of header.split(',')) {
        const sel = part.trim();
        assert.ok(
          sel.startsWith('.mpl-section'),
          `Unscoped CSS selector detected: "${sel}"`
        );
      }
    }
    i = blockEnd === -1 ? stripped.length : blockEnd + 1;
  }
});

test('JS custom element is idempotent, multi-instance safe, keyboard operable, and cleans up', () => {
  const jsCode = read('assets/multipurpose-listing.js');

  class FakeElement extends EventTarget {
    constructor(tag = 'div') {
      super();
      this.tagName = tag.toUpperCase();
      this.dataset = {};
      this.attributes = {};
      this.children = [];
      const clsSet = new Set();
      this.classList = {
        add: (...names) => names.forEach((n) => clsSet.add(n)),
        has: (n) => clsSet.has(n),
        contains: (n) => clsSet.has(n)
      };
      this.disabled = false;
      this.hidden = false;
      this.textContent = '';
      this.scrollLeft = 0;
      this.scrollWidth = 0;
      this.clientWidth = 0;
      this._rect = { width: 280 };
    }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) { return this.attributes[k]; }
    getBoundingClientRect() { return this._rect; }
    querySelector(selector) {
      const cls = selector.startsWith('.') ? selector.slice(1) : null;
      const walk = (node) => {
        for (const child of node.children) {
          if (cls && child.classList.has(cls)) return child;
          const nested = walk(child);
          if (nested) return nested;
        }
        return null;
      };
      return walk(this);
    }
    querySelectorAll(selector) {
      const cls = selector.startsWith('.') ? selector.slice(1) : null;
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (cls && child.classList.has(cls)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
  }

  const registry = new Map();
  let observerCount = 0;
  let disconnectedObserverCount = 0;

  class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      observerCount += 1;
    }
    observe() {}
    disconnect() { disconnectedObserverCount += 1; }
  }

  const doc = new EventTarget();
  const win = Object.assign(new EventTarget(), {
    getComputedStyle: () => ({ direction: 'ltr', columnGap: '16px', gap: '16px' }),
    matchMedia: () => ({ matches: false })
  });

  const sandbox = {
    window: win,
    document: doc,
    HTMLElement: FakeElement,
    AbortController,
    ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: (fn) => { fn(); return 1; },
    cancelAnimationFrame: () => {},
    customElements: {
      define(name, ctor) {
        if (registry.has(name)) {
          throw new Error(`Duplicate custom element registration: ${name}`);
        }
        registry.set(name, ctor);
      },
      get(name) {
        return registry.get(name);
      }
    }
  };
  sandbox.window.customElements = sandbox.customElements;
  sandbox.window.ResizeObserver = FakeResizeObserver;

  // Execute script TWICE to verify idempotent loading (no duplicate declaration/registration error)
  vm.runInNewContext(jsCode, sandbox);
  vm.runInNewContext(jsCode, sandbox);

  const MplListing = registry.get('mpl-listing');
  assert.ok(MplListing, 'mpl-listing custom element must be registered');

  function createSliderInstance(scrollWidth, clientWidth) {
    const el = new MplListing();
    el.dataset.enableSlider = 'true';

    const controls = new FakeElement('div');
    controls.classList.add('mpl-controls');

    const prevBtn = new FakeElement('button');
    prevBtn.classList.add('mpl-arrow', 'mpl-arrow--prev');

    const nextBtn = new FakeElement('button');
    nextBtn.classList.add('mpl-arrow', 'mpl-arrow--next');

    const track = new FakeElement('ul');
    track.classList.add('mpl-track');
    track.scrollWidth = scrollWidth;
    track.clientWidth = clientWidth;
    track.scrollBy = ({ left }) => {
      const max = Math.max(0, track.scrollWidth - track.clientWidth);
      track.scrollLeft = Math.max(0, Math.min(max, track.scrollLeft + left));
      track.dispatchEvent(new Event('scroll'));
    };
    track.scrollTo = ({ left }) => {
      const max = Math.max(0, track.scrollWidth - track.clientWidth);
      track.scrollLeft = Math.max(0, Math.min(max, left));
      track.dispatchEvent(new Event('scroll'));
    };

    for (let i = 0; i < 4; i += 1) {
      const item = new FakeElement('li');
      item.classList.add('mpl-track__item');
      item._rect = { width: 280 };
      track.children.push(item);
    }

    const liveRegion = new FakeElement('div');
    liveRegion.classList.add('mpl-live-region');

    controls.children.push(prevBtn, nextBtn);
    el.children.push(controls, track, liveRegion);
    el.connectedCallback();
    return { el, controls, prevBtn, nextBtn, track, liveRegion };
  }

  // Two independent instances on the same page
  const instA = createSliderInstance(1168, 576);
  const instB = createSliderInstance(1168, 576);

  assert.equal(instA.prevBtn.disabled, true);
  assert.equal(instA.nextBtn.disabled, false);
  assert.equal(instB.prevBtn.disabled, true);
  assert.equal(instB.nextBtn.disabled, false);

  // Click Next on A: only A scrolls, B stays untouched
  instA.nextBtn.dispatchEvent(new Event('click'));
  assert.equal(instA.track.scrollLeft, 296);
  assert.equal(instB.track.scrollLeft, 0);
  assert.equal(instA.prevBtn.disabled, false);
  assert.equal(instB.prevBtn.disabled, true);
  assert.match(instA.liveRegion.textContent, /Scrolled forward/);

  // Click Next again on A to reach end (maxScroll = 592)
  instA.nextBtn.dispatchEvent(new Event('click'));
  assert.equal(instA.track.scrollLeft, 592);
  assert.equal(instA.nextBtn.disabled, true);
  assert.equal(instA.nextBtn.getAttribute('aria-disabled'), 'true');

  // Keyboard navigation on B
  const rightEvt = new Event('keydown');
  rightEvt.key = 'ArrowRight';
  rightEvt.preventDefault = () => {};
  instB.track.dispatchEvent(rightEvt);
  assert.equal(instB.track.scrollLeft, 296);

  const endEvt = new Event('keydown');
  endEvt.key = 'End';
  endEvt.preventDefault = () => {};
  instB.track.dispatchEvent(endEvt);
  assert.equal(instB.track.scrollLeft, 592);
  assert.equal(instB.nextBtn.disabled, true);

  const homeEvt = new Event('keydown');
  homeEvt.key = 'Home';
  homeEvt.preventDefault = () => {};
  instB.track.dispatchEvent(homeEvt);
  assert.equal(instB.track.scrollLeft, 0);
  assert.equal(instB.prevBtn.disabled, true);

  // No-overflow instance hides controls
  const instFit = createSliderInstance(500, 600);
  assert.equal(instFit.controls.hidden, true);
  assert.equal(instFit.prevBtn.disabled, true);
  assert.equal(instFit.nextBtn.disabled, true);

  // Disconnect cleans up ResizeObserver and AbortController listeners
  instA.el.disconnectedCallback();
  instB.el.disconnectedCallback();
  instFit.el.disconnectedCallback();
  assert.equal(observerCount, 3);
  assert.equal(disconnectedObserverCount, 3);

  // Clicking after disconnect must not scroll
  instA.prevBtn.dispatchEvent(new Event('click'));
  assert.equal(instA.track.scrollLeft, 592);
});

test('Preview server serves preview/index.html + assets and blocks path traversal', async () => {
  const { spawn } = require('node:child_process');
  const http = require('node:http');
  const port = 3456;

  const proc = spawn(process.execPath, [path.join(ROOT, 'preview', 'preview-server.js')], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const get = (reqPath) => new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
  });

  try {
    // Wait until server is ready
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Preview server startup timeout')), 3000);
      proc.stdout.on('data', (chunk) => {
        if (chunk.toString().includes('listening')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timeout);
        reject(new Error(`Server exited prematurely with ${code}`));
      });
    });

    const home = await get('/preview/index.html');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /text\/html/);
    assert.match(home.body, /<mpl-listing/);

    const cssRes = await get('/assets/multipurpose-listing.css');
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers['content-type'], /text\/css/);

    const jsRes = await get('/assets/multipurpose-listing.js');
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers['content-type'], /javascript/);

    const traversal = await get('/../../etc/passwd');
    assert.equal(traversal.status, 403);
  } finally {
    proc.kill('SIGTERM');
  }
});
