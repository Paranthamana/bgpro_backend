const { getContext } = require('../shared/context/tenant.context');
const subscriptions = require('../modules/subscriptions/subscription.service');

module.exports = async function requireSubscription(req, res, next) {
    const { businessId } = getContext(req);
    await subscriptions.requireAccess(businessId);
    next();
};
