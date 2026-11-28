class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = undefined) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

class ValidationError extends AppError {
  constructor(message, details) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'Forbidden: tenant access denied') {
    super(message, 403, 'FORBIDDEN');
  }
}

class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

class UnprocessableEntityError extends AppError {
  constructor(message, details) {
    super(message, 422, 'UNPROCESSABLE_ENTITY', details);
  }
}

class RateLimitError extends AppError {
  constructor(message = 'Shopify API rate limit exceeded', details) {
    super(message, 429, 'RATE_LIMITED', details);
  }
}

class UpstreamError extends AppError {
  constructor(message = 'Upstream Shopify API error', statusCode = 502, details) {
    super(message, statusCode, 'UPSTREAM_ERROR', details);
  }
}

class ServiceUnavailableError extends AppError {
  constructor(message = 'Shopify integration is not configured') {
    super(message, 503, 'SERVICE_UNAVAILABLE');
  }
}

module.exports = {
  AppError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
  RateLimitError,
  UpstreamError,
  ServiceUnavailableError
};
