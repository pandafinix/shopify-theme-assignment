const logger = require('../utils/logger');

function errorHandler(err, req, res, next) {
  logger.error('Unhandled Application Error', err);

  const statusCode = err.status || (err.message && err.message.includes('404') ? 404 : 500);

  res.status(statusCode).json({
    error: err.name || 'InternalServerError',
    message: err.message || 'An unexpected error occurred while processing the request',
    path: req.originalUrl,
    timestamp: new Date().toISOString()
  });
}

module.exports = errorHandler;
