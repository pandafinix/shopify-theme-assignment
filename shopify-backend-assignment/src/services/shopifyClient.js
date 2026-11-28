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
const TOKEN_EXPIRY_SAFETY_MARGIN_MS = 60_000;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createShopifyClient({
  config,
  logger,
  fetchFn = globalThis.fetch,
  sleepFn = defaultSleep,
  nowFn = Date.now,
  maxRetries = 3,
  initialBackoffMs = 400
}) {
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch implementation is required for ShopifyClient');
  }

  let cachedToken =
    config.adminAccessToken && !config.adminAccessToken.includes('replace_with')
      ? config.adminAccessToken
      : '';
  let cachedTokenExpiresAtMs = cachedToken ? Infinity : 0;

  const endpoint = () =>
    `https://${config.shopDomain}/admin/api/${config.apiVersion}/graphql.json`;

  const tokenEndpoint = () =>
    `https://${config.shopDomain}/admin/oauth/access_token`;

  async function getToken(forceRefresh = false) {
    if (
      !forceRefresh &&
      cachedToken &&
      nowFn() < cachedTokenExpiresAtMs - TOKEN_EXPIRY_SAFETY_MARGIN_MS
    ) {
      return cachedToken;
    }

    if (config.hasClientCredentials?.()) {
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: config.clientId,
        client_secret: config.clientSecret
      });

      const response = await fetchFn(tokenEndpoint(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json'
        },
        body: body.toString()
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new UpstreamError(
          `Shopify client-credentials token request failed with HTTP ${response.status}`,
          502,
          { upstreamStatus: response.status, body: errorBody.slice(0, 300) }
        );
      }

      const tokenPayload = await response.json();
      if (!tokenPayload?.access_token) {
        throw new UpstreamError('Shopify token response did not include access_token', 502);
      }

      const expiresInSec = Number(tokenPayload.expires_in) || 86_399;
      cachedToken = tokenPayload.access_token;
      cachedTokenExpiresAtMs = nowFn() + expiresInSec * 1000;
      logger.info('Refreshed Shopify Admin access token via client_credentials grant', {
        shopDomain: config.shopDomain,
        expiresInSec
      });
      return cachedToken;
    }

    if (cachedToken) {
      return cachedToken;
    }

    throw new ServiceUnavailableError(
      'Shopify credentials are not configured. Set SHOPIFY_SHOP_DOMAIN and either SHOPIFY_ADMIN_ACCESS_TOKEN or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET in .env.'
    );
  }

  function computeBackoffMs(attempt, retryAfterHeader) {
    const retrySeconds = Number(retryAfterHeader);
    const headerMs = Number.isFinite(retrySeconds) && retrySeconds > 0 ? retrySeconds * 1000 : 0;
    const expMs = initialBackoffMs * Math.pow(2, attempt - 1);
    return Math.max(headerMs, expMs);
  }

  async function request(query, variables = {}, attempt = 1, refreshedAfter401 = false) {
    if (!config.isShopifyConfigured()) {
      throw new ServiceUnavailableError(
        'Shopify credentials are not configured. Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN (or SHOPIFY_CLIENT_ID/SHOPIFY_CLIENT_SECRET) in .env.'
      );
    }

    const accessToken = await getToken(false);

    try {
      const response = await fetchFn(endpoint(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Shopify-Access-Token': accessToken
        },
        body: JSON.stringify({ query, variables })
      });

      if (response.status === 401 && !refreshedAfter401 && config.hasClientCredentials?.()) {
        logger.warn('Shopify Admin token returned HTTP 401; refreshing via client_credentials grant');
        await getToken(true);
        return request(query, variables, attempt, true);
      }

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
          return request(query, variables, attempt + 1, refreshedAfter401);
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
          502,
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
          return request(query, variables, attempt + 1, refreshedAfter401);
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
        return request(query, variables, attempt + 1, refreshedAfter401);
      }

      throw new UpstreamError(`Network error calling Shopify Admin API: ${err.message}`, 502);
    }
  }

  return { request, getToken };
}

module.exports = {
  createShopifyClient
};
