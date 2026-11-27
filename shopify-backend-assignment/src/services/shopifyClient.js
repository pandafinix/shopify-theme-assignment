const {
  RateLimitError,
  ServiceUnavailableError,
  UpstreamError
} = require('../utils/errors');

const TRANSIENT_HTTP_STATUSES = new Set([429, 502, 503, 504]);
const TRANSIENT_ERROR_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET'
]);

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createShopifyClient({
  config,
  logger,
  fetchFn = globalThis.fetch,
  sleepFn = defaultSleep,
  maxRetries = 3,
  initialBackoffMs = 400
}) {
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch implementation is required for ShopifyClient');
  }

  const endpoint = () =>
    `https://${config.shopDomain}/admin/api/${config.apiVersion}/graphql.json`;

  function computeBackoffMs(attempt, retryAfterHeader) {
    const retrySeconds = Number(retryAfterHeader);
    const headerMs = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds * 1000 : 0;
    const expMs = initialBackoffMs * Math.pow(2, attempt - 1);
    return Math.max(headerMs, expMs);
  }

  async function request(query, variables = {}, attempt = 1) {
    if (!config.isShopifyConfigured()) {
      throw new ServiceUnavailableError(
        'Shopify credentials are not configured. Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN in .env.'
      );
    }

    try {
      const response = await fetchFn(endpoint(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Shopify-Access-Token': config.adminAccessToken
        },
        body: JSON.stringify({ query, variables })
      });

      if (TRANSIENT_HTTP_STATUSES.has(response.status)) {
        if (attempt <= maxRetries) {
          const delayMs = computeBackoffMs(attempt, response.headers?.get?.('Retry-After'));
          logger.warn('Transient Shopify HTTP response; backing off before retry', {
            status: response.status,
            attempt,
            maxRetries,
            delayMs
          });
          await sleepFn(delayMs);
          return request(query, variables, attempt + 1);
        }

        if (response.status === 429) {
          throw new RateLimitError('Shopify Admin API rate limit exceeded after retries');
        }
        throw new UpstreamError(
          `Shopify Admin API returned HTTP ${response.status} after retries`,
          502
        );
      }

      if (!response.ok) {
        const errorBody = await response.text();
        throw new UpstreamError(
          `Shopify Admin API request failed with HTTP ${response.status}`,
          response.status >= 400 && response.status < 500 ? 502 : 502,
          { upstreamStatus: response.status, body: errorBody.slice(0, 500) }
        );
      }

      const payload = await response.json();

      const isGraphqlThrottled =
        Array.isArray(payload.errors) &&
        payload.errors.some((e) => e?.extensions?.code === 'THROTTLED');

      if (isGraphqlThrottled) {
        if (attempt <= maxRetries) {
          const delayMs = computeBackoffMs(attempt);
          logger.warn('Shopify GraphQL THROTTLED error; backing off before retry', {
            attempt,
            maxRetries,
            delayMs,
            throttleStatus: payload.extensions?.cost?.throttleStatus
          });
          await sleepFn(delayMs);
          return request(query, variables, attempt + 1);
        }
        throw new RateLimitError('Shopify GraphQL API throttled after maximum retries');
      }

      if (Array.isArray(payload.errors) && payload.errors.length > 0) {
        throw new UpstreamError('Shopify GraphQL query returned top-level errors', 502, {
          errors: payload.errors.map((e) => ({
            message: e.message,
            code: e.extensions?.code
          }))
        });
      }

      if (payload.extensions?.cost?.throttleStatus) {
        logger.debug('Shopify GraphQL query cost', payload.extensions.cost.throttleStatus);
      }

      return payload;
    } catch (err) {
      if (err.statusCode) {
        throw err;
      }

      const code = err?.code || err?.cause?.code;
      const isTransientNetwork =
        TRANSIENT_ERROR_CODES.has(code) || err.name === 'TypeError';

      if (isTransientNetwork && attempt <= maxRetries) {
        const delayMs = computeBackoffMs(attempt);
        logger.warn('Transient network failure calling Shopify API; retrying', {
          code: code || err.name,
          attempt,
          delayMs
        });
        await sleepFn(delayMs);
        return request(query, variables, attempt + 1);
      }

      throw new UpstreamError(`Network error calling Shopify Admin API: ${err.message}`, 502);
    }
  }

  return { request };
}

module.exports = {
  createShopifyClient
};
