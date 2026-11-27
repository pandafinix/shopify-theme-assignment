const crypto = require('node:crypto');
const { GET_PRODUCTS_QUERY, GET_PRODUCT_BY_ID_QUERY } = require('../graphql/queries');
const {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
  PRODUCT_DELETE_MUTATION
} = require('../graphql/mutations');
const { NotFoundError, UnprocessableEntityError } = require('../utils/errors');

function toProductGid(id) {
  const str = String(id).trim();
  return str.startsWith('gid://') ? str : `gid://shopify/Product/${str}`;
}

function toVariantGid(id) {
  const str = String(id).trim();
  return str.startsWith('gid://') ? str : `gid://shopify/ProductVariant/${str}`;
}

function normalizeProduct(node) {
  if (!node) return null;
  const variants = (node.variants?.edges || []).map((edge) => {
    const v = edge.node;
    return {
      id: v.id,
      title: v.title,
      price: v.price,
      compareAtPrice: v.compareAtPrice ?? null,
      sku: v.sku ?? null,
      inventoryQuantity: v.inventoryQuantity ?? null,
      inventoryItem: v.inventoryItem || null
    };
  });

  return {
    id: node.id,
    title: node.title,
    handle: node.handle || null,
    description: node.description ?? null,
    descriptionHtml: node.descriptionHtml ?? null,
    status: node.status,
    vendor: node.vendor ?? null,
    productType: node.productType ?? null,
    tags: Array.isArray(node.tags) ? node.tags : [],
    totalInventory: node.totalInventory ?? null,
    createdAt: node.createdAt || null,
    updatedAt: node.updatedAt || null,
    variants
  };
}

function createProductService({ shopifyClient, inventoryService }) {
  async function listProducts({ first, after, last, before, status, search }) {
    const queryParts = [];
    if (status) {
      queryParts.push(`status:${status.toUpperCase()}`);
    }
    if (search) {
      queryParts.push(search.trim());
    }

    const variables = {
      query: queryParts.length > 0 ? queryParts.join(' ') : null
    };

    if (last !== undefined) {
      variables.last = last;
      if (before) variables.before = before;
    } else {
      variables.first = first ?? 10;
      if (after) variables.after = after;
    }

    const res = await shopifyClient.request(GET_PRODUCTS_QUERY, variables);
    const conn = res.data?.products;

    const products = (conn?.edges || []).map((edge) => ({
      cursor: edge.cursor,
      ...normalizeProduct(edge.node)
    }));

    return {
      products,
      pageInfo: conn?.pageInfo || {
        hasNextPage: false,
        hasPreviousPage: false,
        startCursor: null,
        endCursor: null
      }
    };
  }

  async function getProduct(id) {
    const gid = toProductGid(id);
    const res = await shopifyClient.request(GET_PRODUCT_BY_ID_QUERY, { id: gid });
    const product = res.data?.product;
    if (!product) {
      throw new NotFoundError(`Product ${gid} not found`);
    }
    return normalizeProduct(product);
  }

  async function createProduct(payload, idempotencyKey = crypto.randomUUID()) {
    const productInput = {
      title: payload.title.trim()
    };
    if (payload.descriptionHtml !== undefined) {
      productInput.descriptionHtml = payload.descriptionHtml;
    } else if (payload.description !== undefined) {
      productInput.descriptionHtml = payload.description;
    }
    if (payload.vendor !== undefined) productInput.vendor = payload.vendor;
    if (payload.productType !== undefined) productInput.productType = payload.productType;
    if (payload.status !== undefined) productInput.status = payload.status.toUpperCase();
    if (Array.isArray(payload.tags)) productInput.tags = payload.tags;

    const createRes = await shopifyClient.request(PRODUCT_CREATE_MUTATION, {
      product: productInput
    });
    const createPayload = createRes.data?.productCreate;
    if (createPayload?.userErrors?.length > 0) {
      throw new UnprocessableEntityError('Shopify productCreate rejected input', createPayload.userErrors);
    }

    let createdProduct = normalizeProduct(createPayload?.product);
    const defaultVariant = createdProduct?.variants?.[0];

    // Configure variant price / compareAtPrice / SKU if supplied
    if (payload.variant && defaultVariant) {
      const variantUpdate = { id: defaultVariant.id };
      if (payload.variant.price !== undefined) {
        variantUpdate.price = String(payload.variant.price);
      }
      if (payload.variant.compareAtPrice !== undefined) {
        variantUpdate.compareAtPrice =
          payload.variant.compareAtPrice === null ? null : String(payload.variant.compareAtPrice);
      }
      if (payload.variant.sku !== undefined) {
        variantUpdate.inventoryItem = { sku: String(payload.variant.sku), tracked: true };
      } else if (payload.inventory) {
        variantUpdate.inventoryItem = { tracked: true };
      }

      const varRes = await shopifyClient.request(PRODUCT_VARIANTS_BULK_UPDATE_MUTATION, {
        productId: createdProduct.id,
        variants: [variantUpdate]
      });
      const varErrors = varRes.data?.productVariantsBulkUpdate?.userErrors || [];
      if (varErrors.length > 0) {
        throw new UnprocessableEntityError('Shopify productVariantsBulkUpdate rejected variant input', varErrors);
      }

      const updatedVariants = varRes.data?.productVariantsBulkUpdate?.productVariants;
      if (Array.isArray(updatedVariants) && updatedVariants.length > 0) {
        createdProduct = { ...createdProduct, variants: updatedVariants };
      }
    }

    let inventoryResult = null;
    if (payload.inventory && payload.inventory.quantity !== undefined) {
      const targetInventoryItemId =
        payload.inventory.inventoryItemId || createdProduct?.variants?.[0]?.inventoryItem?.id;

      if (!targetInventoryItemId) {
        throw new UnprocessableEntityError(
          'Unable to resolve inventoryItemId for initial inventory setup'
        );
      }

      inventoryResult = await inventoryService.setQuantity({
        inventoryItemId: targetInventoryItemId,
        locationId: payload.inventory.locationId,
        quantity: payload.inventory.quantity,
        reason: payload.inventory.reason || 'correction',
        idempotencyKey
      });
    }

    return {
      product: createdProduct,
      inventory: inventoryResult
    };
  }

  async function updateProduct(id, payload, idempotencyKey = crypto.randomUUID()) {
    const productGid = toProductGid(id);
    let updatedProduct = null;

    const hasProductFields =
      payload.title !== undefined ||
      payload.description !== undefined ||
      payload.descriptionHtml !== undefined ||
      payload.vendor !== undefined ||
      payload.productType !== undefined ||
      payload.status !== undefined ||
      payload.tags !== undefined;

    if (hasProductFields) {
      const productInput = { id: productGid };
      if (payload.title !== undefined) productInput.title = payload.title.trim();
      if (payload.descriptionHtml !== undefined) {
        productInput.descriptionHtml = payload.descriptionHtml;
      } else if (payload.description !== undefined) {
        productInput.descriptionHtml = payload.description;
      }
      if (payload.vendor !== undefined) productInput.vendor = payload.vendor;
      if (payload.productType !== undefined) productInput.productType = payload.productType;
      if (payload.status !== undefined) productInput.status = payload.status.toUpperCase();
      if (Array.isArray(payload.tags)) productInput.tags = payload.tags;

      const updateRes = await shopifyClient.request(PRODUCT_UPDATE_MUTATION, {
        product: productInput
      });
      const updatePayload = updateRes.data?.productUpdate;
      if (updatePayload?.userErrors?.length > 0) {
        throw new UnprocessableEntityError('Shopify productUpdate rejected input', updatePayload.userErrors);
      }
      if (!updatePayload?.product) {
        throw new NotFoundError(`Product ${productGid} not found`);
      }
      updatedProduct = normalizeProduct(updatePayload.product);
    }

    let updatedVariants = null;
    if (Array.isArray(payload.variants) && payload.variants.length > 0) {
      const variantInputs = payload.variants.map((v) => {
        const entry = { id: toVariantGid(v.id) };
        if (v.price !== undefined) entry.price = String(v.price);
        if (v.compareAtPrice !== undefined) {
          entry.compareAtPrice = v.compareAtPrice === null ? null : String(v.compareAtPrice);
        }
        if (v.sku !== undefined) {
          entry.inventoryItem = { sku: String(v.sku) };
        }
        return entry;
      });

      const varRes = await shopifyClient.request(PRODUCT_VARIANTS_BULK_UPDATE_MUTATION, {
        productId: productGid,
        variants: variantInputs
      });
      const varErrors = varRes.data?.productVariantsBulkUpdate?.userErrors || [];
      if (varErrors.length > 0) {
        throw new UnprocessableEntityError('Shopify productVariantsBulkUpdate failed', varErrors);
      }
      updatedVariants = varRes.data?.productVariantsBulkUpdate?.productVariants || [];
    }

    let inventoryResult = null;
    if (payload.inventory) {
      let targetInventoryItemId = payload.inventory.inventoryItemId;

      if (!targetInventoryItemId) {
        const sourceProduct = updatedProduct || (await getProduct(productGid));
        const matchedVariant = payload.inventory.variantId
          ? sourceProduct.variants.find(
              (v) => v.id === toVariantGid(payload.inventory.variantId)
            )
          : sourceProduct.variants[0];

        targetInventoryItemId = matchedVariant?.inventoryItem?.id;
      }

      if (!targetInventoryItemId) {
        throw new UnprocessableEntityError(
          'Could not resolve inventoryItemId for inventory update'
        );
      }

      if (payload.inventory.quantity !== undefined) {
        inventoryResult = await inventoryService.setQuantity({
          inventoryItemId: targetInventoryItemId,
          locationId: payload.inventory.locationId,
          quantity: payload.inventory.quantity,
          reason: payload.inventory.reason || 'correction',
          idempotencyKey
        });
      } else if (payload.inventory.delta !== undefined) {
        inventoryResult = await inventoryService.adjustQuantity({
          inventoryItemId: targetInventoryItemId,
          locationId: payload.inventory.locationId,
          delta: payload.inventory.delta,
          reason: payload.inventory.reason || 'correction',
          idempotencyKey
        });
      }
    }

    if (!updatedProduct) {
      updatedProduct = await getProduct(productGid);
    } else if (updatedVariants) {
      updatedProduct = { ...updatedProduct, variants: updatedVariants };
    }

    return {
      product: updatedProduct,
      inventory: inventoryResult
    };
  }

  async function deleteProduct(id) {
    const productGid = toProductGid(id);
    const delRes = await shopifyClient.request(PRODUCT_DELETE_MUTATION, {
      input: { id: productGid }
    });
    const delPayload = delRes.data?.productDelete;
    if (delPayload?.userErrors?.length > 0) {
      throw new UnprocessableEntityError('Shopify productDelete rejected input', delPayload.userErrors);
    }
    if (!delPayload?.deletedProductId) {
      throw new NotFoundError(`Product ${productGid} not found`);
    }
    return {
      deletedProductId: delPayload.deletedProductId
    };
  }

  return {
    listProducts,
    getProduct,
    createProduct,
    updateProduct,
    deleteProduct,
    toProductGid
  };
}

module.exports = {
  createProductService,
  toProductGid,
  toVariantGid
};
