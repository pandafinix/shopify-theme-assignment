const crypto = require('node:crypto');
const { formatUtcToIst } = require('../utils/time');
const {
  normalizeShopifyEvent,
  normalizeDeploymentEvent,
  UNKNOWN_ACTOR_LABEL
} = require('./activityNormalizer');
const { ForbiddenError, NotFoundError } = require('../utils/errors');

function computeFieldDiff(previousObj, nextObj) {
  if (!previousObj || !nextObj) {
    return {
      changedFields: [],
      previousValues: null,
      updatedValues: nextObj || null,
      diffStatus: nextObj ? 'partial_after_only' : 'unavailable'
    };
  }

  const keys = new Set([...Object.keys(previousObj), ...Object.keys(nextObj)]);
  const changedFields = [];
  const previousValues = {};
  const updatedValues = {};

  for (const key of keys) {
    const prevVal = previousObj[key];
    const nextVal = nextObj[key];
    if (prevVal === undefined && nextVal === undefined) continue;
    if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
      changedFields.push(key);
      previousValues[key] = prevVal ?? null;
      updatedValues[key] = nextVal ?? null;
    }
  }

  return {
    changedFields,
    previousValues,
    updatedValues,
    diffStatus: 'available'
  };
}

function mapActivityRow(row) {
  if (!row) return null;
  const changedFields = row.changed_fields_json ? JSON.parse(row.changed_fields_json) : [];
  const previousValues = row.previous_values_json ? JSON.parse(row.previous_values_json) : null;
  const updatedValues = row.updated_values_json ? JSON.parse(row.updated_values_json) : null;

  return {
    id: row.id,
    storeId: row.store_id,
    storeName: row.store_name || null,
    shopDomain: row.shop_domain || null,
    sourceEventId: row.source_event_id,
    category: row.category,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    resourceName: row.resource_name,
    action: row.action,
    description: row.description,
    actorId: row.actor_id,
    actorName: row.actor_name,
    actorType: row.actor_type,
    attributionStatus: row.attribution_status,
    attributionNote:
      row.attribution_status === 'unknown'
        ? 'Actor identity was not supplied by this Shopify webhook payload; system explicitly avoided guessing.'
        : null,
    sourceSurface: row.source_surface,
    changedFields,
    previousValues,
    updatedValues,
    diffStatus: row.diff_status,
    diffNote:
      row.diff_status === 'partial_after_only'
        ? 'No prior resource snapshot existed before this event; showing post-change payload values only.'
        : row.diff_status === 'unavailable'
          ? 'Before/after diff unavailable (out-of-order late event or deleted resource without snapshot).'
          : null,
    eventTimestampUtc: row.event_timestamp_utc,
    eventTimestampIst: formatUtcToIst(row.event_timestamp_utc),
    receivedAtUtc: row.received_at_utc,
    receivedAtIst: formatUtcToIst(row.received_at_utc),
    ingestionDelayMs: row.ingestion_delay_ms,
    isOutOfOrder: Boolean(row.is_out_of_order)
  };
}

function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  // Mitigate spreadsheet CSV formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function createActivityService({ db, logger }) {
  function recordDelivery({ storeId, shopDomain, topic, deliveryId, status, retryCount = 0, errorSummary = null, rawPayload = null }) {
    db.prepare(`
      INSERT INTO webhook_deliveries (
        id, store_id, shop_domain, topic, delivery_id, received_at_utc,
        processing_status, retry_count, error_summary, raw_payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `del_${crypto.randomUUID()}`,
      storeId || null,
      shopDomain || null,
      topic,
      deliveryId,
      new Date().toISOString(),
      status,
      retryCount,
      errorSummary,
      rawPayload ? JSON.stringify(rawPayload) : null
    );
  }

  function ingestNormalizedEvent({ store, sourceEventId, topic, normalized, rawPayload }) {
    const receivedAtUtc = new Date().toISOString();

    // Check duplicate before mutating snapshots
    const existing = db
      .prepare('SELECT id FROM activities WHERE store_id = ? AND source_event_id = ?')
      .get(store.id, sourceEventId);

    if (existing) {
      recordDelivery({
        storeId: store.id,
        shopDomain: store.shop_domain,
        topic,
        deliveryId: sourceEventId,
        status: 'duplicate'
      });

      const full = db
        .prepare(`
          SELECT a.*, s.store_name, s.shop_domain
          FROM activities a
          JOIN stores s ON s.id = a.store_id
          WHERE a.id = ?
        `)
        .get(existing.id);

      return { duplicate: true, activity: mapActivityRow(full) };
    }

    // Check out-of-order arrival relative to latest recorded event for this resource
    const latestForResource = db
      .prepare(`
        SELECT MAX(event_timestamp_utc) AS max_ts
        FROM activities
        WHERE store_id = ? AND resource_type = ? AND resource_id = ?
      `)
      .get(store.id, normalized.resourceType, normalized.resourceId);

    const isOutOfOrder =
      Boolean(latestForResource?.max_ts) &&
      normalized.eventTimestampUtc < latestForResource.max_ts;

    // Snapshot-based diffing (strictly preserving timestamp order)
    const priorSnapshotRow = db
      .prepare(`
        SELECT snapshot_json, event_timestamp_utc
        FROM resource_snapshots
        WHERE store_id = ? AND resource_type = ? AND resource_id = ?
      `)
      .get(store.id, normalized.resourceType, normalized.resourceId);

    let diff;
    if (isOutOfOrder) {
      diff = {
        changedFields: [],
        previousValues: null,
        updatedValues: normalized.snapshot || null,
        diffStatus: 'unavailable'
      };
    } else if (normalized.action === 'deleted') {
      diff = {
        changedFields: priorSnapshotRow ? Object.keys(JSON.parse(priorSnapshotRow.snapshot_json)) : [],
        previousValues: priorSnapshotRow ? JSON.parse(priorSnapshotRow.snapshot_json) : null,
        updatedValues: null,
        diffStatus: priorSnapshotRow ? 'available' : 'unavailable'
      };
      db.prepare(`
        DELETE FROM resource_snapshots
        WHERE store_id = ? AND resource_type = ? AND resource_id = ?
      `).run(store.id, normalized.resourceType, normalized.resourceId);
    } else if (priorSnapshotRow && normalized.snapshot) {
      const priorSnapshot = JSON.parse(priorSnapshotRow.snapshot_json);
      diff = computeFieldDiff(priorSnapshot, normalized.snapshot);
      db.prepare(`
        UPDATE resource_snapshots
        SET snapshot_json = ?, event_timestamp_utc = ?, updated_at_utc = ?
        WHERE store_id = ? AND resource_type = ? AND resource_id = ?
      `).run(
        JSON.stringify(normalized.snapshot),
        normalized.eventTimestampUtc,
        receivedAtUtc,
        store.id,
        normalized.resourceType,
        normalized.resourceId
      );
    } else if (normalized.snapshot) {
      diff = {
        changedFields: Object.keys(normalized.snapshot),
        previousValues: null,
        updatedValues: normalized.snapshot,
        diffStatus: 'partial_after_only'
      };
      db.prepare(`
        INSERT INTO resource_snapshots (
          store_id, resource_type, resource_id, snapshot_json, event_timestamp_utc, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        store.id,
        normalized.resourceType,
        normalized.resourceId,
        JSON.stringify(normalized.snapshot),
        normalized.eventTimestampUtc,
        receivedAtUtc
      );
    } else {
      diff = {
        changedFields: [],
        previousValues: null,
        updatedValues: null,
        diffStatus: 'unavailable'
      };
    }

    const delayMs = Math.max(
      0,
      new Date(receivedAtUtc).getTime() - new Date(normalized.eventTimestampUtc).getTime()
    );

    const activityId = `act_${crypto.randomUUID()}`;
    db.prepare(`
      INSERT INTO activities (
        id, store_id, source_event_id, category, resource_type, resource_id,
        resource_name, action, description, actor_id, actor_name, actor_type,
        attribution_status, source_surface, changed_fields_json, previous_values_json,
        updated_values_json, diff_status, event_timestamp_utc, received_at_utc,
        ingestion_delay_ms, is_out_of_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      activityId,
      store.id,
      sourceEventId,
      normalized.category,
      normalized.resourceType,
      normalized.resourceId,
      normalized.resourceName,
      normalized.action,
      normalized.description,
      normalized.actorId,
      normalized.actorName || UNKNOWN_ACTOR_LABEL,
      normalized.actorType || 'unknown',
      normalized.attributionStatus || 'unknown',
      normalized.sourceSurface,
      JSON.stringify(diff.changedFields),
      diff.previousValues ? JSON.stringify(diff.previousValues) : null,
      diff.updatedValues ? JSON.stringify(diff.updatedValues) : null,
      diff.diffStatus,
      normalized.eventTimestampUtc,
      receivedAtUtc,
      delayMs,
      isOutOfOrder ? 1 : 0
    );

    recordDelivery({
      storeId: store.id,
      shopDomain: store.shop_domain,
      topic,
      deliveryId: sourceEventId,
      status: 'processed'
    });

    const saved = db
      .prepare(`
        SELECT a.*, s.store_name, s.shop_domain
        FROM activities a
        JOIN stores s ON s.id = a.store_id
        WHERE a.id = ?
      `)
      .get(activityId);

    logger.info('Ingested master log activity', {
      activityId,
      storeId: store.id,
      category: normalized.category,
      action: normalized.action,
      attributionStatus: normalized.attributionStatus,
      isOutOfOrder
    });

    return { duplicate: false, activity: mapActivityRow(saved) };
  }

  function ingestShopifyWebhook({ store, topic, deliveryId, payload, rawBuffer }) {
    const sourceEventId =
      (deliveryId && String(deliveryId).trim()) ||
      `sha256-${crypto.createHash('sha256').update(rawBuffer).digest('hex')}`;
    const normalized = normalizeShopifyEvent(topic, payload, 'shopify_webhook');
    return ingestNormalizedEvent({
      store,
      sourceEventId,
      topic,
      normalized,
      rawPayload: payload
    });
  }

  function ingestDeploymentWebhook({ store, deliveryId, payload, rawBuffer }) {
    const sourceEventId =
      (deliveryId && String(deliveryId).trim()) ||
      `deploy-${crypto.createHash('sha256').update(rawBuffer).digest('hex')}`;
    const normalized = normalizeDeploymentEvent(payload);
    return ingestNormalizedEvent({
      store,
      sourceEventId,
      topic: 'deployments/theme',
      normalized,
      rawPayload: payload
    });
  }

  function buildWhereClause(filters = {}, authScope) {
    const clauses = [];
    const params = [];

    if (authScope?.role === 'store') {
      if (filters.storeId && filters.storeId !== authScope.storeId) {
        throw new ForbiddenError('Tenant key cannot access activities for another store');
      }
      if (filters.shopDomain && filters.shopDomain.toLowerCase() !== authScope.shopDomain) {
        throw new ForbiddenError('Tenant key cannot access activities for another store domain');
      }
      clauses.push('a.store_id = ?');
      params.push(authScope.storeId);
    } else {
      if (filters.storeId) {
        clauses.push('a.store_id = ?');
        params.push(filters.storeId);
      }
      if (filters.shopDomain) {
        clauses.push('s.shop_domain = ?');
        params.push(filters.shopDomain.trim().toLowerCase());
      }
    }

    if (filters.category) {
      clauses.push('a.category = ?');
      params.push(filters.category.trim().toLowerCase());
    }
    if (filters.action) {
      clauses.push('a.action = ?');
      params.push(filters.action.trim().toLowerCase());
    }
    if (filters.actorType) {
      clauses.push('a.actor_type = ?');
      params.push(filters.actorType.trim().toLowerCase());
    }
    if (filters.attributionStatus) {
      clauses.push('a.attribution_status = ?');
      params.push(filters.attributionStatus.trim().toLowerCase());
    }
    if (filters.fromUtc) {
      clauses.push('a.event_timestamp_utc >= ?');
      params.push(filters.fromUtc);
    }
    if (filters.toUtc) {
      clauses.push('a.event_timestamp_utc <= ?');
      params.push(filters.toUtc);
    }
    if (filters.search) {
      const like = `%${filters.search.trim()}%`;
      clauses.push('(a.resource_name LIKE ? OR a.resource_id LIKE ? OR a.description LIKE ?)');
      params.push(like, like, like);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    return { whereSql, params };
  }

  function listActivities(filters = {}, authScope) {
    const limit = Math.min(Math.max(Number(filters.limit) || 25, 1), 100);
    const offset = Math.max(Number(filters.offset) || 0, 0);
    const { whereSql, params } = buildWhereClause(filters, authScope);

    const totalRow = db
      .prepare(`SELECT COUNT(*) AS total FROM activities a JOIN stores s ON s.id = a.store_id ${whereSql}`)
      .get(...params);

    const rows = db
      .prepare(`
        SELECT a.*, s.store_name, s.shop_domain
        FROM activities a
        JOIN stores s ON s.id = a.store_id
        ${whereSql}
        ORDER BY a.event_timestamp_utc DESC, a.received_at_utc DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params, limit, offset);

    return {
      items: rows.map(mapActivityRow),
      pagination: {
        total: totalRow.total,
        limit,
        offset,
        hasMore: offset + rows.length < totalRow.total
      }
    };
  }

  function getActivityById(id, authScope) {
    const row = db
      .prepare(`
        SELECT a.*, s.store_name, s.shop_domain
        FROM activities a
        JOIN stores s ON s.id = a.store_id
        WHERE a.id = ?
      `)
      .get(id);

    if (!row) {
      throw new NotFoundError(`Activity ${id} not found`);
    }

    if (authScope?.role === 'store' && row.store_id !== authScope.storeId) {
      throw new ForbiddenError('Tenant key cannot read an activity belonging to another store');
    }

    return mapActivityRow(row);
  }

  function getSummary(filters = {}, authScope) {
    const { whereSql, params } = buildWhereClause(filters, authScope);

    const totals = db
      .prepare(`
        SELECT
          COUNT(*) AS totalEvents,
          SUM(CASE WHEN a.attribution_status = 'unknown' THEN 1 ELSE 0 END) AS unknownActorEvents,
          SUM(CASE WHEN a.is_out_of_order = 1 THEN 1 ELSE 0 END) AS outOfOrderEvents
        FROM activities a
        JOIN stores s ON s.id = a.store_id
        ${whereSql}
      `)
      .get(...params);

    const byCategory = db
      .prepare(`
        SELECT a.category AS key, COUNT(*) AS count
        FROM activities a
        JOIN stores s ON s.id = a.store_id
        ${whereSql}
        GROUP BY a.category
      `)
      .all(...params);

    const byAction = db
      .prepare(`
        SELECT a.action AS key, COUNT(*) AS count
        FROM activities a
        JOIN stores s ON s.id = a.store_id
        ${whereSql}
        GROUP BY a.action
      `)
      .all(...params);

    const storesCountRow =
      authScope?.role === 'store'
        ? { count: 1 }
        : db.prepare("SELECT COUNT(*) AS count FROM stores WHERE installation_status = 'active'").get();

    const deadLettersRow =
      authScope?.role === 'store'
        ? db
            .prepare("SELECT COUNT(*) AS count FROM webhook_deliveries WHERE store_id = ? AND processing_status = 'dead_letter'")
            .get(authScope.storeId)
        : db
            .prepare("SELECT COUNT(*) AS count FROM webhook_deliveries WHERE processing_status = 'dead_letter'")
            .get();

    return {
      totalEvents: totals.totalEvents || 0,
      unknownActorEvents: totals.unknownActorEvents || 0,
      outOfOrderEvents: totals.outOfOrderEvents || 0,
      activeStores: storesCountRow.count || 0,
      deadLetterDeliveries: deadLettersRow.count || 0,
      byCategory,
      byAction
    };
  }

  function exportActivitiesCsv(filters = {}, authScope) {
    const { whereSql, params } = buildWhereClause(filters, authScope);
    const rows = db
      .prepare(`
        SELECT a.*, s.store_name, s.shop_domain
        FROM activities a
        JOIN stores s ON s.id = a.store_id
        ${whereSql}
        ORDER BY a.event_timestamp_utc DESC
        LIMIT 1000
      `)
      .all(...params);

    const headers = [
      'id',
      'event_timestamp_ist',
      'event_timestamp_utc',
      'received_at_ist',
      'store_name',
      'shop_domain',
      'category',
      'resource_type',
      'resource_id',
      'resource_name',
      'action',
      'description',
      'actor_name',
      'actor_type',
      'attribution_status',
      'source_surface',
      'diff_status',
      'changed_fields',
      'is_out_of_order'
    ];

    const lines = [headers.join(',')];
    for (const row of rows) {
      const item = mapActivityRow(row);
      const cells = [
        item.id,
        item.eventTimestampIst,
        item.eventTimestampUtc,
        item.receivedAtIst,
        item.storeName,
        item.shopDomain,
        item.category,
        item.resourceType,
        item.resourceId,
        item.resourceName,
        item.action,
        item.description,
        item.actorName,
        item.actorType,
        item.attributionStatus,
        item.sourceSurface,
        item.diffStatus,
        item.changedFields.join('|'),
        item.isOutOfOrder ? 'true' : 'false'
      ];
      lines.push(cells.map(escapeCsvCell).join(','));
    }
    return lines.join('\r\n');
  }

  return {
    ingestShopifyWebhook,
    ingestDeploymentWebhook,
    recordDelivery,
    listActivities,
    getActivityById,
    getSummary,
    exportActivitiesCsv
  };
}

module.exports = {
  createActivityService,
  computeFieldDiff
};
