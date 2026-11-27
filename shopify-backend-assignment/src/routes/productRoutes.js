const express = require('express');
const productService = require('../services/productService');
const {
  validateCreateProduct,
  validateUpdateProduct
} = require('../middleware/requestValidator');
const logger = require('../utils/logger');

const router = express.Router();

/**
 * GET /api/products
 * Fetch products through GraphQL Admin API.
 * Supports cursor pagination (?first=10&after=cursor) and status filtering (?status=ACTIVE)
 */
router.get('/', async (req, res, next) => {
  try {
    const { first, after, last, before, status, query } = req.query;

    const data = await productService.getProducts({
      first: first || 10,
      after,
      last,
      before,
      status,
      query
    });

    res.json({
      success: true,
      data: data.products,
      pageInfo: data.pageInfo,
      meta: {
        count: data.products.length,
        statusFilter: status || 'ALL'
      }
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/products/:id
 * Retrieve a specific product by ID
 */
router.get('/:id', async (req, res, next) => {
  try {
    const product = await productService.getProductById(req.params.id);
    if (!product) {
      return res.status(404).json({
        success: false,
        error: 'Not Found',
        message: `Product with ID ${req.params.id} was not found`
      });
    }

    res.json({
      success: true,
      data: product
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/products
 * Create a product with title, description, vendor, productType, tags, and optional initial inventory.
 */
router.post('/', validateCreateProduct, async (req, res, next) => {
  try {
    const product = await productService.createProduct(req.body);

    res.status(201).json({
      success: true,
      message: 'Product created successfully',
      data: product
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/products/:id
 * Update supported product fields, variant pricing, and inventory quantities.
 */
router.put('/:id', validateUpdateProduct, async (req, res, next) => {
  try {
    const result = await productService.updateProduct(req.params.id, req.body);

    res.json({
      success: true,
      message: 'Product updated successfully',
      data: result.product,
      updatedVariants: result.updatedVariants,
      inventoryAdjustment: result.inventoryResult
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
