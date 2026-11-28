const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { themeCheckRun } = require('@shopify/theme-check-node');

const ROOT = path.resolve(__dirname, '..');

// Authoritative Shopify schema setting types loaded directly from Shopify's official theme-check package
const officialSettingSchema = require('@shopify/theme-check-docs-updater/data/setting.json');
const OFFICIAL_SHOPIFY_SETTING_TYPES = new Set(officialSettingSchema.properties.type.enum);

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function getNestedKey(obj, dottedKey) {
  return dottedKey.split('.').reduce((acc, part) => (acc && part in acc ? acc[part] : undefined), obj);
}

test('Official Shopify Theme Check (@shopify/theme-check-node) reports 0 offenses', async () => {
  const { offenses } = await themeCheckRun(ROOT);
  assert.deepEqual(
    offenses.map((o) => `${o.check} ${o.uri}:${o.start.line + 1} ${o.message}`),
    []
  );
});

test('Section schema validates against official Shopify setting.json enum (includes article_list, excludes page_list)', () => {
  assert.equal(OFFICIAL_SHOPIFY_SETTING_TYPES.has('article_list'), true);
  assert.equal(OFFICIAL_SHOPIFY_SETTING_TYPES.has('page_list'), false);

  const liquid = read('sections/multipurpose-listing.liquid');
  const match = liquid.match(/\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/);
  assert.ok(match, 'Section must contain a {% schema %} block');

  const schema = JSON.parse(match[1]);
  assert.equal(schema.tag, 'section');
  assert.ok(Array.isArray(schema.settings) && schema.settings.length >= 18);
  assert.ok(Array.isArray(schema.presets) && schema.presets.length === 4);
  assert.ok(Array.isArray(schema.blocks) && schema.blocks.some((b) => b.type === 'page_item'));
  assert.ok(schema.disabled_on && Array.isArray(schema.disabled_on.groups));

  for (const setting of schema.settings) {
    assert.ok(
      OFFICIAL_SHOPIFY_SETTING_TYPES.has(setting.type),
      `Unsupported Shopify setting type "${setting.type}" on setting "${setting.id}"`
    );
  }
  for (const block of schema.blocks) {
    for (const setting of block.settings || []) {
      assert.ok(
        OFFICIAL_SHOPIFY_SETTING_TYPES.has(setting.type),
        `Unsupported Shopify block setting type "${setting.type}"`
      );
    }
  }

  const contentType = schema.settings.find((s) => s.id === 'content_type');
  assert.ok(contentType);
  assert.deepEqual(
    contentType.options.map((o) => o.value),
    ['products', 'collections', 'articles', 'pages']
  );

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

  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < stripped.length) {
    const open = stripped.indexOf('{', i);
    const close = stripped.indexOf('}', i);
    if (open === -1 && close === -1) break;
    if (close !== -1 && (open === -1 || close < open)) {
      i = close + 1;
      continue;
    }
    const header = stripped.slice(i, open).trim();
    if (header.startsWith('@')) {
      i = open + 1;
      continue;
    }
    const blockEnd = stripped.indexOf('}', open + 1);
    if (header) {
      for (const part of header.split(',')) {
        const sel = part.trim();
        assert.ok(sel.startsWith('.mpl-section'), `Unscoped CSS selector detected: "${sel}"`);
      }
    }
    i = blockEnd === -1 ? stripped.length : blockEnd + 1;
  }
});

test('JS custom element executes in real JSDOM with 2 instances, boundary disabled states, and no duplicate listeners', () => {
  const jsCode = read('assets/multipurpose-listing.js');

  const html = `<!doctype html><html><body>
    <section id="shopify-section-a">
      <div id="mpl-section-a" class="mpl-section">
        <mpl-listing data-section-id="a" data-enable-slider="true">
          <div class="mpl-controls">
            <button type="button" class="mpl-arrow mpl-arrow--prev" disabled>Prev</button>
            <button type="button" class="mpl-arrow mpl-arrow--next">Next</button>
          </div>
          <ul class="mpl-track" tabindex="0">
            <li class="mpl-track__item">1</li>
            <li class="mpl-track__item">2</li>
            <li class="mpl-track__item">3</li>
            <li class="mpl-track__item">4</li>
          </ul>
          <div class="mpl-live-region" aria-live="polite"></div>
        </mpl-listing>
      </div>
    </section>
    <section id="shopify-section-b">
      <div id="mpl-section-b" class="mpl-section">
        <mpl-listing data-section-id="b" data-enable-slider="true">
          <div class="mpl-controls">
            <button type="button" class="mpl-arrow mpl-arrow--prev" disabled>Prev</button>
            <button type="button" class="mpl-arrow mpl-arrow--next">Next</button>
          </div>
          <ul class="mpl-track" tabindex="0">
            <li class="mpl-track__item">1</li>
            <li class="mpl-track__item">2</li>
            <li class="mpl-track__item">3</li>
            <li class="mpl-track__item">4</li>
          </ul>
          <div class="mpl-live-region" aria-live="polite"></div>
        </mpl-listing>
      </div>
    </section>
  </body></html>`;

  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.myshopify.com/' });
  const { window } = dom;
  const { document } = window;

  // Provide synchronous RAF and layout geometry (JSDOM has no CSS layout engine)
  window.requestAnimationFrame = (fn) => { fn(); return 1; };
  window.cancelAnimationFrame = () => {};
  window.matchMedia = () => ({ matches: false });

  const observerInstances = [];
  window.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.disconnected = false; observerInstances.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  };

  const scrollCalls = { a: 0, b: 0 };

  function instrumentInstance(key, selector) {
    const listing = document.querySelector(selector);
    const track = listing.querySelector('.mpl-track');
    const items = listing.querySelectorAll('.mpl-track__item');

    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 1168 });
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 576 });
    track.style.gap = '16px';

    let currentLeft = 0;
    Object.defineProperty(track, 'scrollLeft', {
      configurable: true,
      get: () => currentLeft,
      set: (val) => { currentLeft = val; }
    });

    items.forEach((item) => {
      item.getBoundingClientRect = () => ({ width: 280 });
    });

    track.scrollBy = ({ left }) => {
      scrollCalls[key] += 1;
      const max = Math.max(0, track.scrollWidth - track.clientWidth);
      currentLeft = Math.max(0, Math.min(max, currentLeft + left));
      track.dispatchEvent(new window.Event('scroll'));
    };

    track.scrollTo = ({ left }) => {
      const max = Math.max(0, track.scrollWidth - track.clientWidth);
      currentLeft = Math.max(0, Math.min(max, left));
      track.dispatchEvent(new window.Event('scroll'));
    };

    return {
      listing,
      track,
      controls: listing.querySelector('.mpl-controls'),
      prevBtn: listing.querySelector('.mpl-arrow--prev'),
      nextBtn: listing.querySelector('.mpl-arrow--next'),
      liveRegion: listing.querySelector('.mpl-live-region')
    };
  }

  const instA = instrumentInstance('a', '#mpl-section-a mpl-listing');
  const instB = instrumentInstance('b', '#mpl-section-b mpl-listing');

  // Load script TWICE to simulate duplicate script tags from two section instances
  dom.window.eval(jsCode);
  dom.window.eval(jsCode);

  assert.ok(window.customElements.get('mpl-listing'), 'mpl-listing must be registered');

  // Re-attach once to simulate Theme Editor section reload and verify AbortController prevents duplicate listeners
  const parentA = instA.listing.parentElement;
  parentA.removeChild(instA.listing);
  parentA.appendChild(instA.listing);
  assert.equal(observerInstances[0].disconnected, true, 'Old ResizeObserver must disconnect on detach');

  // Initial boundary state: at start (0), prev is disabled, next is enabled
  assert.equal(instA.prevBtn.disabled, true);
  assert.equal(instA.nextBtn.disabled, false);
  assert.equal(instB.prevBtn.disabled, true);
  assert.equal(instB.nextBtn.disabled, false);

  // Click Next once on A: exactly 1 listener fires (scrollCalls.a === 1), B untouched
  instA.nextBtn.click();
  assert.equal(scrollCalls.a, 1, 'Listener must fire exactly once per click');
  assert.equal(scrollCalls.b, 0, 'Instance B must remain untouched');
  assert.equal(instA.track.scrollLeft, 296);
  assert.equal(instB.track.scrollLeft, 0);
  assert.equal(instA.prevBtn.disabled, false);
  assert.equal(instA.nextBtn.disabled, false);
  assert.match(instA.liveRegion.textContent, /Scrolled forward/);

  // Click Next again on A to reach end (maxScroll = 592)
  instA.nextBtn.click();
  assert.equal(scrollCalls.a, 2);
  assert.equal(instA.track.scrollLeft, 592);
  assert.equal(instA.nextBtn.disabled, true);
  assert.equal(instA.nextBtn.getAttribute('aria-disabled'), 'true');
  assert.equal(instA.prevBtn.disabled, false);

  // Click Prev twice on A to return to start (0)
  instA.prevBtn.click();
  assert.equal(instA.track.scrollLeft, 296);
  assert.equal(instA.nextBtn.disabled, false);
  instA.prevBtn.click();
  assert.equal(instA.track.scrollLeft, 0);
  assert.equal(instA.prevBtn.disabled, true);
  assert.equal(instA.prevBtn.getAttribute('aria-disabled'), 'true');

  // Keyboard navigation on B
  instB.track.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  assert.equal(instB.track.scrollLeft, 296);
  instB.track.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
  assert.equal(instB.track.scrollLeft, 592);
  assert.equal(instB.nextBtn.disabled, true);
  instB.track.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
  assert.equal(instB.track.scrollLeft, 0);
  assert.equal(instB.prevBtn.disabled, true);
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
