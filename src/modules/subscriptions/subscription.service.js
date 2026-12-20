const repository = require('./subscription.repository');
const AppError = require('../../shared/errors/app.error');

// The interval is inclusive at the start and exclusive at the end.
function evaluate(row) {
    if (!row) return { status: 'MISSING', accessAllowed: false, daysRemaining: 0 };
    const { checkedAt, startsAt, trialEndsAt, cancelledAt, ...details } = row;
    let status = row.status;
    let endsAt = row.endsAt;
    if (status === 'TRIAL' && trialEndsAt && trialEndsAt < endsAt) endsAt = trialEndsAt;
    if (status === 'TRIAL' || status === 'ACTIVE') {
        if (cancelledAt && cancelledAt <= checkedAt) status = 'CANCELLED';
        else if (checkedAt >= endsAt) status = 'EXPIRED';
        else if (checkedAt < startsAt) status = 'NOT_STARTED';
    }
    const accessAllowed = (status === 'TRIAL' || (status === 'ACTIVE' && !!row.planCode))
        && startsAt <= checkedAt && checkedAt < endsAt;
    return {
        ...details, status, startsAt, endsAt, accessAllowed,
        daysRemaining: accessAllowed ? Math.ceil((endsAt - checkedAt) / 86400000) : 0
    };
}

async function current(businessId, trx) {
    return evaluate(await repository.current(businessId, trx));
}

async function requireAccess(businessId, trx) {
    const subscription = await current(businessId, trx);
    if (!subscription.accessAllowed) {
        throw new AppError(subscription.status === 'EXPIRED' ? 'SUBSCRIPTION_EXPIRED' : 'SUBSCRIPTION_INACTIVE');
    }
    return subscription;
}

// Caller holds the tenant's business row lock so parallel requests cannot take the same slot.
async function requireBranchCapacity(businessId, trx) {
    const { maxBranches } = await requireAccess(businessId, trx);
    if (maxBranches !== null && await repository.activeBranches(businessId, trx) >= maxBranches) {
        throw new AppError('BRANCH_LIMIT_REACHED');
    }
}

async function requireEmployeeCapacity(businessId, trx) {
    const { maxUsers } = await requireAccess(businessId, trx);
    if (maxUsers !== null && await repository.activeEmployees(businessId, trx) >= maxUsers) {
        throw new AppError('EMPLOYEE_LIMIT_REACHED');
    }
}

module.exports = { evaluate, current, requireAccess, requireBranchCapacity, requireEmployeeCapacity,
    plans: repository.plans };
