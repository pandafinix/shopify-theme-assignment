const express = require('express');

function createActivityRouter({ activityService, tenantAuth }) {
  const router = express.Router();

  router.use(tenantAuth.requireTenantOrAdmin);

  router.get('/summary', (req, res, next) => {
    try {
      const summary = activityService.getSummary(req.query, req.auth);
      res.status(200).json({ data: summary });
    } catch (err) {
      next(err);
    }
  });

  router.get('/export', (req, res, next) => {
    try {
      const csv = activityService.exportActivitiesCsv(req.query, req.auth);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="shopify-master-logs.csv"');
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.get('/', (req, res, next) => {
    try {
      const result = activityService.listActivities(req.query, req.auth);
      res.status(200).json({
        data: result.items,
        pagination: result.pagination
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res, next) => {
    try {
      const activity = activityService.getActivityById(req.params.id, req.auth);
      res.status(200).json({ data: activity });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = {
  createActivityRouter
};
