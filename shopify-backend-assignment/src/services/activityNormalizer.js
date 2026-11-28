const { toIsoUtc } = require('../utils/time');
const { UnprocessableEntityError } = require('../utils/errors');

const UNKNOWN_ACTOR_LABEL = 'Unknown / not supplied by event source';

function resolveActor(payload, defaultSurface = 'shopify_webhook') {
  // Never guess store owner/admin when Shopify webhook omits actor metadata
  if (payload?.actor && typeof payload.actor === 'object') {
    const actorName = payload.actor.name || payload.actor.username || payload.actor.email;
    const actorType = payload.actor.type || 'human';
    if (actorName) {
      return {
        actorId: payload.actor.id ? String(payload.actor.id) : null,
        actorName: String(actorName),
        actorType: String(actorType),
        attributionStatus: 'verified'
      };
    }
  }

  if (defaultSurface === 'git_ci_cd' && (payload.author || payload.committer || payload.pipeline)) {
    const actorName = payload.author || payload.committer || payload.pipeline;
    return {
      actorId: payload.actorId ? String(payload.actorId) : null,
      actorName: String(actorName),
      actorType: payload.author ? 'human' : 'deployment_system',
      attributionStatus: 'verified'
    };
  }

  if (payload?.user_id) {
    return {
      actorId: String(payload.user_id),
      actorName: payload.user_name ? String(payload.user_name) : `Staff User #${payload.user_id}`,
      actorType: 'human',
      attributionStatus: 'verified'
    };
  }

  return {
    actorId: null,
    actorName: UNKNOWN_ACTOR_LABEL,
    actorType: 'unknown',
    attributionStatus: 'unknown'
  };
}

function normalizeProductSnapshot(payload) {
  const variants = Array.isArray(payload.variants)
    ? payload.variants.map((v) => ({
        id: String(v.admin_graphql_api_id || v.id || ''),
        title: v.title || null,
        price: v.price !== undefined ? String(v.price) : null,
        compareAtPrice: v.compare_at_price !== undefined ? String(v.compare_at_price) : null,
        sku: v.sku || null
      }))
    : undefined;

  return {
    title: payload.title ?? null,
    status: payload.status ? String(payload.status).toUpperCase() : null,
    vendor: payload.vendor ?? null,
    productType: payload.product_type ?? null,
    handle: payload.handle ?? null,
    tags: payload.tags ?? null,
    variants
  };
}

function normalizeCollectionSnapshot(payload) {
  return {
    title: payload.title ?? null,
    handle: payload.handle ?? null,
    sortOrder: payload.sort_order ?? null,
    publishedScope: payload.published_scope ?? null,
    bodyHtml: payload.body_html ?? null,
    rulesCount: Array.isArray(payload.rules) ? payload.rules.length : undefined
  };
}

function normalizeDiscountSnapshot(payload) {
  return {
    title: payload.title ?? null,
    status: payload.status ? String(payload.status).toUpperCase() : null,
    discountType: payload.discount_type || payload.value_type || null,
    value: payload.value !== undefined ? String(payload.value) : null,
    startsAt: payload.starts_at || null,
    endsAt: payload.ends_at || null
  };
}

function normalizeThemeSnapshot(payload) {
  return {
    name: payload.name || payload.theme_name || null,
    role: payload.role || null,
    themeStoreId: payload.theme_store_id ?? null,
    processing: payload.processing ?? undefined
  };
}

function normalizeShopifyEvent(topic, payload, sourceSurface = 'shopify_webhook') {
  if (!topic || typeof topic !== 'string') {
    throw new UnprocessableEntityError('Missing webhook topic');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UnprocessableEntityError('Webhook payload must be a JSON object');
  }

  const normalizedTopic = topic.trim().toLowerCase();
  const [rawCategory, rawAction = 'updated'] = normalizedTopic.split('/');

  const actionMap = {
    create: 'created',
    update: 'updated',
    delete: 'deleted',
    publish: 'published',
    deploy: 'deployed'
  };
  const action = actionMap[rawAction] || rawAction;

  const actor = resolveActor(payload, sourceSurface);

  if (rawCategory === 'products') {
    const resourceId = String(payload.admin_graphql_api_id || payload.id || '');
    if (!resourceId) {
      throw new UnprocessableEntityError('Product webhook missing id / admin_graphql_api_id');
    }
    const resourceName = payload.title ? String(payload.title) : `Product ${resourceId}`;
    return {
      category: 'products',
      resourceType: 'product',
      resourceId,
      resourceName,
      action,
      description: `Product "${resourceName}" ${action}`,
      ...actor,
      sourceSurface,
      snapshot: action === 'deleted' ? null : normalizeProductSnapshot(payload),
      eventTimestampUtc: toIsoUtc(payload.updated_at || payload.created_at)
    };
  }

  if (rawCategory === 'collections') {
    const resourceId = String(payload.admin_graphql_api_id || payload.id || '');
    if (!resourceId) {
      throw new UnprocessableEntityError('Collection webhook missing id / admin_graphql_api_id');
    }
    const resourceName = payload.title ? String(payload.title) : `Collection ${resourceId}`;
    return {
      category: 'collections',
      resourceType: 'collection',
      resourceId,
      resourceName,
      action,
      description: `Collection "${resourceName}" ${action}`,
      ...actor,
      sourceSurface,
      snapshot: action === 'deleted' ? null : normalizeCollectionSnapshot(payload),
      eventTimestampUtc: toIsoUtc(payload.updated_at || payload.published_at || payload.created_at)
    };
  }

  if (rawCategory === 'discounts') {
    const resourceId = String(payload.admin_graphql_api_id || payload.id || '');
    if (!resourceId) {
      throw new UnprocessableEntityError('Discount webhook missing id / admin_graphql_api_id');
    }
    const resourceName = payload.title ? String(payload.title) : `Discount ${resourceId}`;
    return {
      category: 'discounts',
      resourceType: 'discount',
      resourceId,
      resourceIdShort: resourceId,
      resourceName,
      action,
      description: `Discount "${resourceName}" ${action}`,
      ...actor,
      sourceSurface,
      snapshot: action === 'deleted' ? null : normalizeDiscountSnapshot(payload),
      eventTimestampUtc: toIsoUtc(payload.updated_at || payload.created_at)
    };
  }

  if (rawCategory === 'themes') {
    const resourceId = String(payload.admin_graphql_api_id || payload.id || '');
    if (!resourceId) {
      throw new UnprocessableEntityError('Theme webhook missing id / admin_graphql_api_id');
    }
    const resourceName = payload.name ? String(payload.name) : `Theme ${resourceId}`;
    return {
      category: 'themes_and_code',
      resourceType: 'theme',
      resourceId,
      resourceName,
      action,
      description: `Shopify Admin theme "${resourceName}" ${action}`,
      ...actor,
      sourceSurface,
      snapshot: action === 'deleted' ? null : normalizeThemeSnapshot(payload),
      eventTimestampUtc: toIsoUtc(payload.updated_at || payload.created_at)
    };
  }

  throw new UnprocessableEntityError(
    `Unsupported Shopify webhook topic "${topic}". Supported topics: products/*, collections/*, discounts/*, themes/*`
  );
}

function normalizeDeploymentEvent(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UnprocessableEntityError('Deployment payload must be a JSON object');
  }
  const commitSha = payload.commitSha || payload.commit_sha || payload.sha;
  const branch = payload.branch || 'main';
  const themeId = payload.targetThemeId || payload.themeId || 'live-theme';
  if (!commitSha) {
    throw new UnprocessableEntityError('Deployment event requires commitSha');
  }
  const actor = resolveActor(payload, 'git_ci_cd');
  const resourceName = payload.themeName || `${payload.repository || 'theme'}@${branch}`;

  return {
    category: 'themes_and_code',
    resourceType: 'theme_deployment',
    resourceId: String(themeId),
    resourceName,
    action: 'deployed',
    description: `CI/CD deployed commit ${String(commitSha).slice(0, 7)} from branch "${branch}" to theme ${themeId}`,
    ...actor,
    sourceSurface: 'git_ci_cd',
    snapshot: {
      repository: payload.repository || null,
      branch,
      commitSha: String(commitSha),
      commitMessage: payload.commitMessage || null,
      targetThemeId: String(themeId),
      deployedFiles: Array.isArray(payload.changedFiles) ? payload.changedFiles : undefined
    },
    eventTimestampUtc: toIsoUtc(payload.deployedAt || payload.timestamp)
  };
}

module.exports = {
  UNKNOWN_ACTOR_LABEL,
  normalizeShopifyEvent,
  normalizeDeploymentEvent,
  resolveActor
};
