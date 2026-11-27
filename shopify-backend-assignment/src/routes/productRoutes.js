const express = require('express');
const crypto = require('node:crypto');
const {
  validateListProductsQuery,
  validateCreateProductBody,
  validateUpdateProductBody
} = require('../middleware/requestValidator');

function createProductRouter({ productService }) {
  const router = express.Router();

  router.get('/', validateListProductsQuery, async (req, res, next) => {
    try {
      const result = await productService.listProducts(req.validatedQuery);
      res.status(200).json({
        data: result.products,
        pageInfo: result.pageInfo
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const product = await productService.getProduct(req.params.id);
      res.status(200).json({ data: product });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', validateCreateProductBody, async (req, res, next) => {
    try {
      const idempotencyKey = req.get('Idempotency-Key') || crypto.randomUUID();
      const result = await productService.createProduct(req.body, idempotencyKey);
      res.status(201).json({ data: result });
    } catch (err) {
      next(err);
    }
  });

  router.put('/:id', validateUpdateProductBody, async (req, res, next) => {
    try {
      const idempotencyKey = req.get('Idempotency-Key') || crypto.randomUUID();
      const result = await productService.updateProduct(req.params.id, req.body, idempotencyKey);
      res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const result = await productService.deleteProduct(req.params.id);
      res.status(200).json({ data: result });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createProductRouter
};
