const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../src/config/env');
const { createShopifyClient } = require('../src/services/shopifyClient');
const { createLogger, sanitizeValue } = require('../src/utils/logger');

test('ShopifyClient throws 503 ServiceUnavailableError when credentials are not configured', async () => {
  const config = loadConfig({
    shopDomain: 'your-dev-store.myshopify.com',
    adminAccessToken: 'shpat_replace_with_admin_api_access_token'
  });
  const client = createShopifyClient({
    config,
    logger: createLogger('error'),
    fetchFn: async () => {
      throw new Error('fetch should not be called');
    }
  });

  await assert.rejects(
    () => client.request('query { shop { name } }'),
    (err) => err.statusCode === 503 && err.code === 'SERVICE_UNAVAILABLE'
  );
});

test('ShopifyClient retries HTTP 429 and GraphQL THROTTLED with exponential backoff', async () => {
  const sleepCalls = [];
  let attempt = 0;

  const config = loadConfig({
    shopDomain: 'dev-store.myshopify.com',
    adminAccessToken: 'shpat_live_test'
  });

  const client = createShopifyClient({
    config,
    logger: createLogger('error'),
    sleepFn: async (ms) => {
      sleepCalls.push(ms);
    },
    initialBackoffMs: 100,
    maxRetries: 3,
    fetchFn: async () => {
      attempt += 1;
      if (attempt === 1) {
        return {
          ok: false,
          status: 429,
          headers: new Map([['Retry-After', '0.5']]),
          text: async () => 'Too Many Requests'
        };
      }
      if (attempt === 2) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }]
          })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: { products: { edges: [] } },
          extensions: { cost: { throttleStatus: { currentlyAvailable: 950 } } }
        })
      };
    }
  });

  const res = await client.request('query { products { edges { cursor } } }');
  assert.deepEqual(res.data, { products: { edges: [] } });
  assert.equal(attempt, 3);
  assert.deepEqual(sleepCalls, [500, 200]);
});

test('ShopifyClient throws 429 RateLimitError after exhausting retries', async () => {
  const config = loadConfig({
    shopDomain: 'dev-store.myshopify.com',
    adminAccessToken: 'shpat_live_test'
  });

  const client = createShopifyClient({
    config,
    logger: createLogger('error'),
    sleepFn: async () => {},
    maxRetries: 1,
    fetchFn: async () => ({
      ok: false,
      status: 429,
      headers: new Map(),
      text: async () => 'Throttled'
    })
  });

  await assert.rejects(
    () => client.request('query { shop { name } }'),
    (err) => err.statusCode === 429 && err.code === 'RATE_LIMITED'
  );
});

test('Logger sanitizeValue redacts tokens, secrets, hmacs, and PII fields recursively', () => {
  const scrubbed = sanitizeValue({
    shopDomain: 'dev.myshopify.com',
    adminAccessToken: 'shpat_secret_123',
    headers: {
      'X-Shopify-Access-Token': 'shpat_secret_123',
      authorization: 'Bearer abc'
    },
    nested: {
      webhookSecret: 'whsec_999',
      customerEmail: 'person@example.com',
      phone: '+919999999999',
      safeTitle: 'Merino Scarf'
    }
  });

  assert.equal(scrubbed.shopDomain, 'dev.myshopify.com');
  assert.equal(scrubbed.adminAccessToken, '[REDACTED]');
  assert.equal(scrubbed.headers['X-Shopify-Access-Token'], '[REDACTED]');
  assert.equal(scrubbed.headers.authorization, '[REDACTED]');
  assert.equal(scrubbed.nested.webhookSecret, '[REDACTED]');
  assert.equal(scrubbed.nested.customerEmail, '[REDACTED]');
  assert.equal(scrubbed.nested.phone, '[REDACTED]');
  assert.equal(scrubbed.nested.safeTitle, 'Merino Scarf');
});

test('ShopifyClient getToken refreshes 24h token via client_credentials grant on startup and 401', async () => {
  let fakeNow = 1_700_000_000_000;
  let tokenCount = 0;
  let graphqlCount = 0;

  const config = loadConfig({
    shopDomain: 'dev-store.myshopify.com',
    adminAccessToken: 'shpat_initial_expired',
    clientId: 'client_123',
    clientSecret: 'shpss_456'
  });

  const client = createShopifyClient({
    config,
    logger: createLogger('error'),
    nowFn: () => fakeNow,
    fetchFn: async (url) => {
      if (url.endsWith('/admin/oauth/access_token')) {
        tokenCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: `shpat_fresh_${tokenCount}`,
            expires_in: 86399
          })
        };
      }
      graphqlCount += 1;
      if (graphqlCount === 1) {
        return { ok: false, status: 401, text: async () => 'Unauthorized' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { shop: { name: 'Dev Store' } } })
      };
    }
  });

  const res = await client.request('query { shop { name } }');
  assert.deepEqual(res.data, { shop: { name: 'Dev Store' } });
  assert.equal(tokenCount, 1);

  // Subsequent call within 24h uses cached token without refetching
  const t1 = await client.getToken();
  assert.equal(t1, 'shpat_fresh_1');
  assert.equal(tokenCount, 1);

  // Advance clock past 24h -> triggers automatic refresh
  fakeNow += 86_400_000;
  const t2 = await client.getToken();
  assert.equal(t2, 'shpat_fresh_2');
  assert.equal(tokenCount, 2);
});
