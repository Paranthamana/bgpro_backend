const db = require('../../config/database');
const { audit } = require('./admin-auth.repository');
const subscriptions = require('../subscriptions/subscription.repository');
const cast = value => db.raw('CAST(? AS UNSIGNED)', [value]);
const id = column => db.raw('CAST(?? AS CHAR) AS id', [column]);

function plans(connection) {
    return connection('subscription_plans').select(id('id'), 'code', 'name', 'price',
        'billing_cycle as billingCycle', 'currency_code as currency', 'is_active as isActive',
        'max_branches as maxBranches', 'max_users as maxUsers');
}

function businesses(connection) {
    return connection('businesses as b').join('business_types as t', 't.id', 'b.business_type_id')
        .select(id('b.id'), 'b.business_code as businessCode', 'b.business_name as businessName',
            'b.status', 't.code as businessType', 'b.created_at as createdAt');
}

async function paginate(query, { page, limit }) {
    const rows = await query.limit(limit + 1).offset((page - 1) * limit);
    return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit) };
}

exports.businesses = page => paginate(businesses(db).orderBy('b.id', 'desc'), page);
exports.plans = page => paginate(plans(db).orderBy('subscription_plans.id', 'desc'), page);
exports.logs = page => paginate(db('super_admin_audit_logs').select(id('id'),
    db.raw('CAST(admin_id AS CHAR) AS adminId'), db.raw('CAST(business_id AS CHAR) AS businessId'),
    'action', 'details', 'created_at as createdAt').orderBy('super_admin_audit_logs.id', 'desc'), page);

exports.dashboard = async () => {
    // Count one effective subscription per tenant, including periods expired since the last write.
    const [rows] = await db.raw(`
        SELECT COUNT(*) AS businesses,
          COUNT(IF(b.status = 'SUSPENDED', 1, NULL)) AS suspendedBusinesses,
          COUNT(IF(s.status = 'TRIAL' AND s.starts_at <= UTC_TIMESTAMP(3)
            AND s.ends_at > UTC_TIMESTAMP(3) AND COALESCE(s.trial_ends_at,s.ends_at) > UTC_TIMESTAMP(3)
            AND (s.cancelled_at IS NULL OR s.cancelled_at > UTC_TIMESTAMP(3)), 1, NULL)) AS activeTrials,
          COUNT(IF(s.status = 'ACTIVE' AND s.starts_at <= UTC_TIMESTAMP(3)
            AND s.ends_at > UTC_TIMESTAMP(3)
            AND (s.cancelled_at IS NULL OR s.cancelled_at > UTC_TIMESTAMP(3)), 1, NULL)) AS paidSubscriptions,
          COUNT(IF(s.status = 'EXPIRED' OR (s.status IN ('TRIAL','ACTIVE')
            AND (s.cancelled_at IS NULL OR s.cancelled_at > UTC_TIMESTAMP(3))
            AND (s.ends_at <= UTC_TIMESTAMP(3) OR (s.status = 'TRIAL'
            AND s.trial_ends_at <= UTC_TIMESTAMP(3)))), 1, NULL)) AS expiredSubscriptions
        FROM businesses b LEFT JOIN subscriptions s ON s.id = (
            SELECT x.id FROM subscriptions x WHERE x.business_id = b.id
            ORDER BY x.current_business_id IS NOT NULL DESC, x.id DESC LIMIT 1
        )`);
    return rows[0];
};

exports.business = businessId => businesses(db).where('b.id', cast(businessId)).first();
exports.features = businessId => db('features as f')
    .leftJoin('business_features as bf', function () {
        this.on('bf.feature_id', 'f.id').andOn('bf.business_id', cast(businessId));
    }).select('f.code', 'f.name', 'f.is_active as available',
        db.raw('COALESCE(bf.is_enabled, 0) AS enabled')).orderBy('f.code');

exports.savePlan = (adminId, planId, values) => db.transaction(async trx => {
    let before = null;
    if (planId) {
        before = await plans(trx).where('id', cast(planId)).forUpdate().first();
        if (!before) return null;
        await trx('subscription_plans').where('id', cast(planId)).update(values);
    } else {
        await trx('subscription_plans').insert(values);
    }
    const after = await plans(trx).where({ code: before?.code || values.code }).first();
    await audit(trx, adminId, before ? 'PLAN_UPDATE' : 'PLAN_CREATE', { before, after });
    return after;
});

exports.change = (adminId, businessId, action, operation) => db.transaction(async trx => {
    const business_id = cast(businessId);
    const business = await businesses(trx).where('b.id', business_id).forUpdate().first();
    if (!business) return null;
    const sub = () => trx('subscriptions').where({ business_id });
    const tools = {
        status: status => trx('businesses').where('id', business_id).update({ status }),
        feature: code => trx('features').where({ code }).forShare().first(id('id'), 'is_active as available'),
        entitlement: featureId => trx('business_features')
            .where({ business_id, feature_id: cast(featureId) }).first('is_enabled as enabled'),
        setFeature: (featureId, enabled) => trx('business_features')
            .insert({ business_id, feature_id: cast(featureId), is_enabled: enabled })
            .onConflict(['business_id', 'feature_id']).merge(['is_enabled']),
        previous: key => trx('super_admin_audit_logs').where({ request_key: key })
            .first('action', 'details', trx.raw('CAST(business_id AS CHAR) AS businessId')),
        current: () => subscriptions.current(businessId, trx),
        latest: () => sub().orderByRaw('current_business_id IS NOT NULL DESC')
            .orderBy('subscriptions.id', 'desc').forUpdate().first(id('id'), 'status',
                'trial_ends_at as trialEndsAt', 'starts_at as startsAt', 'ends_at as endsAt',
                'cancelled_at as cancelledAt', trx.raw('UTC_TIMESTAMP(3) AS now')),
        plan: code => plans(trx).where({ code, is_active: true }).forShare().first(),
        extend: (row, days) => {
            const end = trx.raw('DATE_ADD(GREATEST(?, ?), INTERVAL ? DAY)',
                [row.now, row.trialEndsAt && row.trialEndsAt < row.endsAt ? row.trialEndsAt : row.endsAt, days]);
            return sub().where('id', cast(row.id)).update({ status: 'TRIAL', trial_ends_at: end, ends_at: end });
        },
        async activate(row, plan, base) {
            if (row && ['TRIAL', 'ACTIVE'].includes(row.status)) {
                // Carry prepaid time into the new period without double-counting history.
                await sub().where('id', cast(row.id)).update({
                    status: 'EXPIRED',
                    ends_at: trx.raw('LEAST(ends_at, GREATEST(UTC_TIMESTAMP(3), starts_at + INTERVAL 1000 MICROSECOND))')
                });
            }
            const interval = plan.billingCycle === 'YEARLY' ? 'YEAR' : 'MONTH';
            await trx('subscriptions').insert({ business_id, status: 'ACTIVE',
                starts_at: trx.fn.now(3), ends_at: trx.raw(
                    'DATE_ADD(GREATEST(UTC_TIMESTAMP(3), ?), INTERVAL 1 ' + interval + ')', [base || trx.fn.now(3)]),
                subscription_plan_id: cast(plan.id), amount: plan.price, currency_code: plan.currency });
        }
    };
    const change = await operation(business, tools);
    if (!change.replay) await audit(trx, adminId, action, change.details, businessId, change.key);
    return change.result;
});
