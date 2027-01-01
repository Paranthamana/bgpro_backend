const repository = require('./admin.repository');
const subscriptions = require('../subscriptions/subscription.service');
const { glassTrialFeatures } = require('../business/signup.policy');
const supportedFeatures = new Set([...glassTrialFeatures, 'BRANCH_CREATION']);
const AppError = require('../../shared/errors/app.error');

function required(row) {
    if (!row) throw new AppError('ADMIN_TARGET_NOT_FOUND');
    return row;
}

function conflict() { throw new AppError('ADMIN_CONFLICT'); }

exports.dashboard = repository.dashboard;
exports.businesses = repository.businesses;
exports.plans = repository.plans;
exports.logs = repository.logs;

exports.business = async id => {
    const business = required(await repository.business(id));
    const subscription = await subscriptions.current(id);
    const features = await repository.features(id);
    return { ...business, subscription, features };
};

exports.plan = async (adminId, id, values) => {
    try {
        return required(await repository.savePlan(adminId, id, values));
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') conflict();
        throw error;
    }
};

exports.status = (adminId, id, status) => repository.change(adminId, id, 'BUSINESS_STATUS',
    async (business, tx) => {
        if (business.status === 'CLOSED') conflict();
        await tx.status(status);
        return { result: { ...business, status }, details: { before: business.status, after: status } };
    }).then(required);

exports.feature = (adminId, id, { code, enabled }) => repository.change(adminId, id, 'FEATURE_CHANGE',
    async (business, tx) => {
        const feature = required(await tx.feature(code));
        if (enabled && (!feature.available || business.businessType !== 'GLASS_HARDWARE'
            || !supportedFeatures.has(code))) throw new AppError('FEATURE_DISABLED');
        const before = await tx.entitlement(feature.id);
        await tx.setFeature(feature.id, enabled);
        return { result: { code, enabled }, details: { code, before: !!before?.enabled, after: enabled } };
    }).then(required);

exports.period = async (adminId, id, { key, input }) => {
    const action = input.days ? 'TRIAL_EXTEND' : 'PAID_RENEWAL';
    try {
        return required(await repository.change(adminId, id, action, async (business, tx) => {
            const previous = await tx.previous(key);
            if (previous) {
                if (previous.businessId !== id || previous.action !== action ||
                    previous.details.input.days !== input.days || previous.details.input.planCode !== input.planCode) {
                    throw new AppError('ADMIN_REQUEST_REUSED');
                }
                return { replay: true, result: previous.details.result };
            }
            if (business.status !== 'ACTIVE') conflict();
            const row = await tx.latest();
            if (row && (row.startsAt > row.now || row.status === 'SUSPENDED')) conflict();
            const before = subscriptions.evaluate(await tx.current());
            let price;
            if (input.days) {
                if (!row || row.cancelledAt || !['TRIAL', 'EXPIRED'].includes(row.status)
                    || !row.trialEndsAt || before.planCode) conflict();
                await tx.extend(row, input.days);
            } else {
                const plan = required(await tx.plan(input.planCode));
                // Do not silently convert unused paid time to another plan.
                if (before.accessAllowed && before.status === 'ACTIVE' && before.planCode !== plan.code) conflict();
                price = { amount: plan.price, currency: plan.currency };
                await tx.activate(row, plan, before.accessAllowed ? before.endsAt : null);
            }
            const result = subscriptions.evaluate(await tx.current());
            return { result, key, details: { input, before, result, price } };
        }));
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('ADMIN_REQUEST_REUSED');
        throw error;
    }
};
