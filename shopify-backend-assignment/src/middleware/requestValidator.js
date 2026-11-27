const { UnprocessableEntityError, ValidationError } = require('../utils/errors');

const ALLOWED_STATUSES = new Set(['ACTIVE', 'DRAFT', 'ARCHIVED']);

function validateListProductsQuery(req, res, next) {
  const { first, after, last, before, status } = req.query;

  if (first !== undefined && last !== undefined) {
    return next(new ValidationError('Provide either "first" or "last" cursor limit, not both'));
  }

  if (first !== undefined) {
    const n = Number(first);
    if (!Number.isInteger(n) || n < 1 || n > 50) {
      return next(new ValidationError('"first" must be an integer between 1 and 50'));
    }
    req.validatedQuery = { ...(req.validatedQuery || {}), first: n };
  }

  if (last !== undefined) {
    const n = Number(last);
    if (!Number.isInteger(n) || n < 1 || n > 50) {
      return next(new ValidationError('"last" must be an integer between 1 and 50'));
    }
    req.validatedQuery = { ...(req.validatedQuery || {}), last: n };
  }

  if (status !== undefined && status !== '') {
    const upper = String(status).trim().toUpperCase();
    if (!ALLOWED_STATUSES.has(upper)) {
      return next(
        new ValidationError(`Invalid status "${status}". Expected ACTIVE, DRAFT, or ARCHIVED`)
      );
    }
    req.validatedQuery = { ...(req.validatedQuery || {}), status: upper };
  }

  req.validatedQuery = {
    ...(req.validatedQuery || {}),
    after: after ? String(after) : undefined,
    before: before ? String(before) : undefined,
    search: req.query.search ? String(req.query.search) : undefined
  };

  return next();
}

function validatePriceField(value, fieldName) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new ValidationError(`${fieldName} must be a non-negative numeric string or number`);
  }
}

function validateInventoryBlock(inventory, requireQuantity = false) {
  if (typeof inventory !== 'object' || inventory === null || Array.isArray(inventory)) {
    throw new ValidationError('"inventory" must be an object');
  }
  const hasQty = inventory.quantity !== undefined;
  const hasDelta = inventory.delta !== undefined;

  if (hasQty && hasDelta) {
    throw new ValidationError('Provide either inventory.quantity or inventory.delta, not both');
  }
  if (requireQuantity && !hasQty) {
    throw new ValidationError('POST /api/products inventory setup requires integer inventory.quantity');
  }
  if (!hasQty && !hasDelta) {
    throw new ValidationError('inventory requires either integer "quantity" or integer "delta"');
  }
  if (hasQty && (!Number.isInteger(inventory.quantity) || inventory.quantity < 0)) {
    throw new ValidationError('inventory.quantity must be a non-negative integer');
  }
  if (hasDelta && !Number.isInteger(inventory.delta)) {
    throw new ValidationError('inventory.delta must be an integer');
  }
}

function validateCreateProductBody(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(new ValidationError('Request body must be a JSON object'));
  }

  if (body.inventoryQuantity !== undefined) {
    return next(
      new UnprocessableEntityError(
        'Shopify does not allow setting inventoryQuantity directly on a product. Use "inventory": { "quantity": <int>, "locationId": "<optional GID>" }.'
      )
    );
  }

  if (typeof body.title !== 'string' || body.title.trim().length === 0) {
    return next(new ValidationError('"title" is required and must be a non-empty string'));
  }

  if (body.status !== undefined) {
    const upper = String(body.status).trim().toUpperCase();
    if (!ALLOWED_STATUSES.has(upper)) {
      return next(
        new ValidationError(`Invalid status "${body.status}". Expected ACTIVE, DRAFT, or ARCHIVED`)
      );
    }
  }

  if (body.tags !== undefined && !Array.isArray(body.tags)) {
    return next(new ValidationError('"tags" must be an array of strings'));
  }

  try {
    if (body.variant !== undefined) {
      if (typeof body.variant !== 'object' || body.variant === null) {
        throw new ValidationError('"variant" must be an object');
      }
      if (body.variant.price !== undefined) {
        validatePriceField(body.variant.price, 'variant.price');
      }
      if (body.variant.compareAtPrice !== undefined && body.variant.compareAtPrice !== null) {
        validatePriceField(body.variant.compareAtPrice, 'variant.compareAtPrice');
      }
    }

    if (body.inventory !== undefined) {
      validateInventoryBlock(body.inventory, true);
    }
  } catch (err) {
    return next(err);
  }

  return next();
}

function validateUpdateProductBody(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return next(new ValidationError('Request body must be a JSON object'));
  }

  if (body.inventoryQuantity !== undefined) {
    return next(
      new UnprocessableEntityError(
        'Cannot modify inventory via a product field. Use "inventory": { "quantity" | "delta", "locationId" } backed by Shopify Inventory APIs.'
      )
    );
  }

  const updatableKeys = [
    'title',
    'description',
    'descriptionHtml',
    'vendor',
    'productType',
    'status',
    'tags',
    'variants',
    'inventory'
  ];
  const hasAny = updatableKeys.some((k) => body[k] !== undefined);
  if (!hasAny) {
    return next(new ValidationError('Provide at least one product, variants, or inventory field to update'));
  }

  if (body.title !== undefined && (typeof body.title !== 'string' || body.title.trim() === '')) {
    return next(new ValidationError('"title" must be a non-empty string when provided'));
  }

  if (body.status !== undefined) {
    const upper = String(body.status).trim().toUpperCase();
    if (!ALLOWED_STATUSES.has(upper)) {
      return next(
        new ValidationError(`Invalid status "${body.status}". Expected ACTIVE, DRAFT, or ARCHIVED`)
      );
    }
  }

  if (body.tags !== undefined && !Array.isArray(body.tags)) {
    return next(new ValidationError('"tags" must be an array of strings'));
  }

  try {
    if (body.variants !== undefined) {
      if (!Array.isArray(body.variants) || body.variants.length === 0) {
        throw new ValidationError('"variants" must be a non-empty array');
      }
      for (const v of body.variants) {
        if (!v || !v.id) {
          throw new ValidationError('Each item in "variants" requires a variant "id"');
        }
        if (v.inventoryQuantity !== undefined) {
          throw new UnprocessableEntityError(
            'Do not pass inventoryQuantity inside variants; use "inventory": { "quantity" | "delta", "locationId" }.'
          );
        }
        if (v.price !== undefined) validatePriceField(v.price, 'variants[].price');
        if (v.compareAtPrice !== undefined && v.compareAtPrice !== null) {
          validatePriceField(v.compareAtPrice, 'variants[].compareAtPrice');
        }
      }
    }

    if (body.inventory !== undefined) {
      validateInventoryBlock(body.inventory, false);
    }
  } catch (err) {
    return next(err);
  }

  return next();
}

function validateWebhookProductPayload(req, res, next) {
  const payload = req.webhookPayload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return next(new ValidationError('Webhook payload must be a JSON object'));
  }

  if (!payload.id && !payload.admin_graphql_api_id) {
    return next(
      new UnprocessableEntityError('Webhook payload missing product identifier (id or admin_graphql_api_id)')
    );
  }

  if (typeof payload.title !== 'string' || payload.title.trim() === '') {
    return next(new UnprocessableEntityError('Webhook payload missing non-empty product "title"'));
  }

  return next();
}

module.exports = {
  validateListProductsQuery,
  validateCreateProductBody,
  validateUpdateProductBody,
  validateWebhookProductPayload
};
