const { timingSafeEqualUtf8 } = require('../utils/crypto');
const { ForbiddenError, UnauthorizedError } = require('../utils/errors');

function createTenantAuthMiddleware({ config, storeService }) {
  function requireTenantOrAdmin(req, res, next) {
    const masterKey = req.get('X-Master-Admin-Key');
    const storeKey = req.get('X-Store-Key');

    if (masterKey && config.masterAdminKey && timingSafeEqualUtf8(masterKey.trim(), config.masterAdminKey)) {
      req.auth = { role: 'master_admin' };
      return next();
    }

    if (storeKey) {
      const store = storeService.findActiveStoreByApiKey(storeKey);
      if (store) {
        req.auth = {
          role: 'store',
          storeId: store.id,
          shopDomain: store.shop_domain
        };
        return next();
      }
    }

    return next(
      new UnauthorizedError(
        'Tenant authorization required. Provide a valid X-Store-Key or X-Master-Admin-Key header.'
      )
    );
  }

  function requireMasterAdmin(req, res, next) {
    if (!config.masterAdminKey) {
      return next(
        new ForbiddenError('MASTER_ADMIN_KEY must be configured to perform admin store management')
      );
    }
    const masterKey = req.get('X-Master-Admin-Key');
    if (!masterKey || !timingSafeEqualUtf8(masterKey.trim(), config.masterAdminKey)) {
      return next(new UnauthorizedError('Valid X-Master-Admin-Key header required'));
    }
    req.auth = { role: 'master_admin' };
    return next();
  }

  return {
    requireTenantOrAdmin,
    requireMasterAdmin
  };
}

module.exports = {
  createTenantAuthMiddleware
};
