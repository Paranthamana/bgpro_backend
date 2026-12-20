const db = require('../../config/database');
const { requireBranchCapacity } = require('../subscriptions/subscription.service');
const unsigned = id => db.raw('CAST(? AS UNSIGNED)', [id]);

function scoped(connection, context) {
    const query = connection('branches').where('business_id', unsigned(context.businessId));
    if (!context.isOwner) {
        if (!context.branchId) return query.whereRaw('1 = 0');
        query.where('id', unsigned(context.branchId));
    }
    return query;
}

function select(query) {
    return query.select(db.raw('CAST(branches.id AS CHAR) AS id'),
        'branch_code as branchCode', 'branch_name as branchName', 'mobile', 'address',
        'city', 'state', 'postal_code as postalCode', 'gstin', 'status',
        'is_main_branch as isMainBranch', 'created_at as createdAt', 'updated_at as updatedAt');
}

exports.list = context => select(scoped(db, context))
    .orderBy('is_main_branch', 'desc').orderBy('branch_code');

exports.get = (context, id) => select(scoped(db, context).where('id', unsigned(id))).first();

exports.create = (context, values) => db.transaction(async trx => {
    await trx('businesses').where('id', unsigned(context.businessId)).forUpdate().first('id');
    await requireBranchCapacity(context.businessId, trx);
    await trx('branches').insert({ ...values, business_id: unsigned(context.businessId) });
    return select(scoped(trx, context).where('branch_code', values.branch_code)).first();
});

// Serialize main-branch and status transitions per tenant. Never expose an unscoped query.
exports.change = (context, id, decide) => db.transaction(async trx => {
    const business = unsigned(context.businessId);
    await trx('businesses').where('id', business).forUpdate().first('id');
    const target = () => scoped(trx, context).where('id', unsigned(id));
    const row = await select(target()).forUpdate().first();
    if (!row) return null;
    const values = decide(row);
    if (values.status === 'ACTIVE' && row.status !== 'ACTIVE') {
        await requireBranchCapacity(context.businessId, trx);
    }
    if (values.is_main_branch && !row.isMainBranch) {
        const current = await scoped(trx, context).where('is_main_branch', true)
            .forUpdate().first(trx.raw('CAST(id AS CHAR) AS currentId'));
        if (current) {
            await scoped(trx, context).where('id', unsigned(current.currentId))
                .update({ is_main_branch: false });
            // Keep an owner assigned to the main location from being locked out later.
            await trx('users').where({ business_id: business, is_owner: true,
                branch_id: unsigned(current.currentId) }).update({ branch_id: unsigned(id) });
        }
    }
    if (Object.keys(values).length) await target().update(values);
    return select(target()).first();
});
