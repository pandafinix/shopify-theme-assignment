const shopifyClient = require('./shopifyClient');
const inventoryService = require('./inventoryService');
const {
  GET_PRODUCTS_QUERY,
  GET_PRODUCT_BY_ID_QUERY
} = require('../graphql/queries');
const {
  PRODUCT_CREATE_MUTATION,
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION
} = require('../graphql/mutations');
const logger = require('../utils/logger');

class ProductService {
  /**
   * Normalize an ID to a Shopify GID if it is numeric
   */
  normalizeGid(id, type = 'Product') {
    if (!id) return id;
    if (String(id).startsWith('gid://shopify/')) return String(id);
    return `gid://shopify/${type}/${id}`;
  }

  /**
   * Fetch paginated products with optional status filter
   */
  async getProducts({ first = 10, after, last, before, status, query }) {
    let queryFilterParts = [];
    if (status) {
      queryFilterParts.push(`status:${status.toUpperCase()}`);
    }
    if (query) {
      queryFilterParts.push(query);
    }

    const variables = {
      first: first ? parseInt(first, 10) : undefined,
      after: after || undefined,
      last: last ? parseInt(last, 10) : undefined,
      before: before || undefined,
      query: queryFilterParts.length > 0 ? queryFilterParts.join(' AND ') : undefined
    };

    logger.info('Fetching products with variables', variables);
    const result = await shopifyClient.request(GET_PRODUCTS_QUERY, variables);

    if (result.errors && result.errors.length > 0) {
      throw new Error(`Shopify GraphQL error: ${result.errors[0].message}`);
    }

    const productsData = result.data?.products;
    if (!productsData) {
      return { products: [], pageInfo: { hasNextPage: false, hasPreviousPage: false } };
    }

    const formattedProducts = productsData.edges.map(edge => {
      const node = edge.node;
      return {
        cursor: edge.cursor,
        id: node.id,
        numericId: node.id.split('/').pop(),
        title: node.title,
        description: node.description,
        status: node.status,
        vendor: node.vendor,
        productType: node.productType,
        tags: node.tags,
        createdAt: node.createdAt,
        updatedAt: node.updatedAt,
        variants: (node.variants?.edges || []).map(vEdge => ({
          id: vEdge.node.id,
          numericId: vEdge.node.id.split('/').pop(),
          title: vEdge.node.title,
          price: vEdge.node.price,
          compareAtPrice: vEdge.node.compareAtPrice,
          sku: vEdge.node.sku,
          inventoryQuantity: vEdge.node.inventoryQuantity,
          inventoryItemId: vEdge.node.inventoryItem?.id
        }))
      };
    });

    return {
      products: formattedProducts,
      pageInfo: productsData.pageInfo
    };
  }

  /**
   * Get single product by ID
   */
  async getProductById(id) {
    const gid = this.normalizeGid(id, 'Product');
    const result = await shopifyClient.request(GET_PRODUCT_BY_ID_QUERY, { id: gid });

    if (result.errors && result.errors.length > 0) {
      throw new Error(`Shopify GraphQL error: ${result.errors[0].message}`);
    }

    const node = result.data?.product;
    if (!node) return null;

    return {
      id: node.id,
      numericId: node.id.split('/').pop(),
      title: node.title,
      description: node.description,
      descriptionHtml: node.descriptionHtml,
      status: node.status,
      vendor: node.vendor,
      productType: node.productType,
      tags: node.tags,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      variants: (node.variants?.edges || []).map(vEdge => ({
        id: vEdge.node.id,
        numericId: vEdge.node.id.split('/').pop(),
        title: vEdge.node.title,
        price: vEdge.node.price,
        compareAtPrice: vEdge.node.compareAtPrice,
        sku: vEdge.node.sku,
        inventoryQuantity: vEdge.node.inventoryQuantity,
        inventoryItemId: vEdge.node.inventoryItem?.id
      }))
    };
  }

  /**
   * Create a new product
   */
  async createProduct({ title, description, descriptionHtml, vendor, productType, tags, status = 'ACTIVE', variants = [], initialInventory }) {
    const productInput = {
      title,
      descriptionHtml: descriptionHtml || (description ? `<p>${description}</p>` : ''),
      vendor,
      productType,
      status: status.toUpperCase(),
      tags: Array.isArray(tags) ? tags : (tags ? tags.split(',').map(t => t.trim()) : [])
    };

    logger.info('Creating product via productCreate', { title, vendor, status });
    const result = await shopifyClient.request(PRODUCT_CREATE_MUTATION, { input: productInput });

    const userErrors = result.data?.productCreate?.userErrors || [];
    if (userErrors.length > 0) {
      const errorMsg = userErrors.map(e => `${e.field?.join('.')}: ${e.message}`).join(', ');
      throw new Error(`Product creation failed: ${errorMsg}`);
    }

    const createdProduct = result.data?.productCreate?.product;

    // Handle initial inventory if requested
    if (initialInventory && createdProduct?.variants?.edges?.length > 0) {
      const firstVariant = createdProduct.variants.edges[0].node;
      const invItemId = firstVariant.inventoryItem?.id;
      if (invItemId) {
        try {
          await inventoryService.setQuantity({
            inventoryItemId: invItemId,
            locationId: initialInventory.locationId,
            quantity: initialInventory.quantity || 0,
            reason: 'correction'
          });
        } catch (invErr) {
          logger.warn('Product created, but setting initial inventory failed', { error: invErr.message });
        }
      }
    }

    return createdProduct;
  }

  /**
   * Update product fields, variant pricing, and inventory
   */
  async updateProduct(id, updatePayload) {
    const gid = this.normalizeGid(id, 'Product');

    const {
      title,
      description,
      descriptionHtml,
      vendor,
      productType,
      status,
      tags,
      variants,
      inventory
    } = updatePayload;

    const input = { id: gid };
    if (title !== undefined) input.title = title;
    if (descriptionHtml !== undefined) input.descriptionHtml = descriptionHtml;
    else if (description !== undefined) input.descriptionHtml = `<p>${description}</p>`;
    if (vendor !== undefined) input.vendor = vendor;
    if (productType !== undefined) input.productType = productType;
    if (status !== undefined) input.status = status.toUpperCase();
    if (tags !== undefined) {
      input.tags = Array.isArray(tags) ? tags : tags.split(',').map(t => t.trim());
    }

    logger.info('Updating product via productUpdate', { id: gid });
    const result = await shopifyClient.request(PRODUCT_UPDATE_MUTATION, { input });

    const userErrors = result.data?.productUpdate?.userErrors || [];
    if (userErrors.length > 0) {
      const errorMsg = userErrors.map(e => `${e.field?.join('.')}: ${e.message}`).join(', ');
      throw new Error(`Product update failed: ${errorMsg}`);
    }

    const updatedProduct = result.data?.productUpdate?.product;

    // Update variant pricing if provided
    let updatedVariants = [];
    if (Array.isArray(variants) && variants.length > 0) {
      const variantInputs = variants.map(v => ({
        id: this.normalizeGid(v.id, 'ProductVariant'),
        price: v.price ? String(v.price) : undefined,
        compareAtPrice: v.compareAtPrice !== undefined ? (v.compareAtPrice ? String(v.compareAtPrice) : null) : undefined,
        sku: v.sku
      }));

      const vResult = await shopifyClient.request(PRODUCT_VARIANTS_BULK_UPDATE_MUTATION, {
        productId: gid,
        variants: variantInputs
      });

      const vErrors = vResult.data?.productVariantsBulkUpdate?.userErrors || [];
      if (vErrors.length > 0) {
        logger.warn('Variant pricing update had user errors', { errors: vErrors });
      }
      updatedVariants = vResult.data?.productVariantsBulkUpdate?.productVariants || [];
    }

    // Update inventory quantity through appropriate inventory APIs
    let inventoryResult = null;
    if (inventory && inventory.inventoryItemId) {
      const inventoryItemId = this.normalizeGid(inventory.inventoryItemId, 'InventoryItem');
      inventoryResult = await inventoryService.setQuantity({
        inventoryItemId,
        locationId: inventory.locationId ? this.normalizeGid(inventory.locationId, 'Location') : undefined,
        quantity: inventory.quantity,
        reason: inventory.reason || 'correction'
      });
    }

    return {
      product: updatedProduct,
      updatedVariants,
      inventoryResult
    };
  }
}

module.exports = new ProductService();
