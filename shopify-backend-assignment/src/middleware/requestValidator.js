/**
 * Request validation middleware for product operations
 */

function validateCreateProduct(req, res, next) {
  const { title, status } = req.body || {};

  if (!title || typeof title !== 'string' || title.trim() === '') {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Product "title" is required and cannot be empty'
    });
  }

  if (status) {
    const validStatuses = ['ACTIVE', 'ARCHIVED', 'DRAFT'];
    if (!validStatuses.includes(status.toUpperCase())) {
      return res.status(400).json({
        error: 'Validation Error',
        message: `Invalid product status: "${status}". Must be one of: ${validStatuses.join(', ')}`
      });
    }
  }

  next();
}

function validateUpdateProduct(req, res, next) {
  const { id } = req.params;
  const { status, inventory, variants } = req.body || {};

  if (!id) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Product ID is required in URL parameter'
    });
  }

  if (status) {
    const validStatuses = ['ACTIVE', 'ARCHIVED', 'DRAFT'];
    if (!validStatuses.includes(status.toUpperCase())) {
      return res.status(400).json({
        error: 'Validation Error',
        message: `Invalid product status: "${status}". Must be one of: ${validStatuses.join(', ')}`
      });
    }
  }

  if (inventory) {
    if (inventory.quantity === undefined || isNaN(parseInt(inventory.quantity, 10))) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'When updating inventory, "quantity" must be a valid integer'
      });
    }
    if (!inventory.inventoryItemId) {
      return res.status(400).json({
        error: 'Validation Error',
        message: 'When updating inventory, "inventoryItemId" is required'
      });
    }
  }

  if (variants && !Array.isArray(variants)) {
    return res.status(400).json({
      error: 'Validation Error',
      message: '"variants" must be an array of variant update objects'
    });
  }

  next();
}

module.exports = {
  validateCreateProduct,
  validateUpdateProduct
};
