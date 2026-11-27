function createErrorHandler({ logger, nodeEnv }) {
  return function errorHandler(err, req, res, _next) {
    const statusCode = Number(err.statusCode) || 500;
    const isServerError = statusCode >= 500;

    logger.error('Request failed', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      code: err.code || 'INTERNAL_ERROR',
      message: err.message
    });

    const body = {
      error: {
        code: err.code || 'INTERNAL_ERROR',
        message: isServerError && nodeEnv === 'production'
          ? 'Internal server error'
          : err.message
      }
    };

    if (err.details !== undefined && (!isServerError || nodeEnv !== 'production')) {
      body.error.details = err.details;
    }

    res.status(statusCode).json(body);
  };
}

module.exports = {
  createErrorHandler
};
