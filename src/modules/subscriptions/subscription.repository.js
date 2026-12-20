const db = require('../../config/database');
const unsigned = id => db.raw('CAST(? AS UNSIGNED)', [id]);

// Prefer the unique trial/paid row. Otherwise show the most recent historical state.
exports.current = (businessId, connection = db) => connection('subscriptions as s')
    .leftJoin('subscription_plans as p', 'p.id', 's.subscription_plan_id')
    .where('s.business_id', unsigned(businessId))
    .orderByRaw('s.current_business_id IS NOT NULL DESC')
    .orderBy('s.id', 'desc')
    .first('s.status', 's.starts_at as startsAt', 's.ends_at as endsAt',
        's.trial_ends_at as trialEndsAt', 's.cancelled_at as cancelledAt',
        'p.code as planCode', 'p.billing_cycle as billingCycle',
        'p.max_branches as maxBranches', 'p.max_users as maxUsers',
        connection.raw('UTC_TIMESTAMP(3) AS checkedAt'));

exports.plans = () => db('subscription_plans').where({ is_active: true })
    .select('code', 'name', 'billing_cycle as billingCycle', 'price',
        'currency_code as currency', 'max_branches as maxBranches', 'max_users as maxUsers')
    .orderBy('code');

exports.activeBranches = async (businessId, trx) => {
    const row = await trx('branches').where({ business_id: unsigned(businessId), status: 'ACTIVE' })
        .count('* as total').first();
    return Number(row.total);
};

exports.activeEmployees = async (businessId, trx) => {
    const row = await trx('users').where({ business_id: unsigned(businessId),
        is_owner: false, status: 'ACTIVE' }).count('* as total').first();
    return Number(row.total);
};
