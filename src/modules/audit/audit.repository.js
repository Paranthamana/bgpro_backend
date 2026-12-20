const db = require('../../config/database');
const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);

// Only server-selected metadata belongs here. Never serialize a request or a full model.
const fields = new Set(['kind', 'method', 'status', 'version', 'sourceId', 'productId', 'quantity',
    'previousBranchId', 'newBranchId', 'roleIds', 'previousRoles', 'permissions', 'previousPermissions',
    'changedFields', 'holdId', 'previousStatus', 'invoiceId']);

exports.record = (trx, context, action, entity, id, details = {}) => {
    if (!trx.isTransaction || Object.keys(details).some(key => !fields.has(key))) {
        throw new Error('Invalid audit write');
    }
    return trx('business_audit_logs').insert({
        business_id: context.businessId, branch_id: context.branchId ?? null, actor_id: context.userId,
        action, entity, entity_id: id, details: JSON.stringify(details)
    });
};

// Authentication runs before tenant middleware. Resolve scope from the verified user.
exports.authentication = async (trx, scope, action, method) => {
    const actor = await trx('users').where({ id: scope.user_id, business_id: scope.business_id })
        .first(trx.raw('CAST(branch_id AS CHAR) AS branchId'));
    await exports.record(trx, { businessId: scope.business_id, userId: scope.user_id,
        branchId: actor.branchId }, action, 'USER', scope.user_id, { method });
};

exports.list = (context, filters) => {
    const q = db('business_audit_logs').where('business_id', cast(context.businessId));
    if (!context.isOwner) q.where('branch_id', cast(context.branchId));
    if (filters.before) q.where('id', '<', cast(filters.before));
    if (filters.actorId) q.where('actor_id', cast(filters.actorId));
    if (filters.entityId) q.where('entity_id', cast(filters.entityId));
    if (filters.entity) q.where('entity', filters.entity);
    if (filters.action) q.where('action', filters.action);
    if (filters.from) q.where('created_at', '>=', filters.from);
    if (filters.to) q.where('created_at', '<=', filters.to + ' 23:59:59.999');
    return q.select(db.raw('CAST(id AS CHAR) AS id, CAST(branch_id AS CHAR) AS branchId'),
        db.raw('CAST(actor_id AS CHAR) AS actorId, CAST(entity_id AS CHAR) AS entityId'),
        'action', 'entity', 'details', 'created_at as createdAt')
        .orderBy('business_audit_logs.id', 'desc').limit(filters.limit + 1);
};
