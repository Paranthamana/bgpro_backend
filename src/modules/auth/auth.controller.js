const auth = require('./auth.service');
const subscriptions = require('../subscriptions/subscription.service');
const { credentials } = require('./auth.validation');
const response = require('../../shared/responses/api.response');

exports.login = async (req, res) => {
    const data = await auth.login(credentials(req.body));
    return response.success(res, 'Login successful', data);
};

exports.me = async (req, res) => {
    const { status, accessAllowed, endsAt, daysRemaining } = await subscriptions.current(req.context.businessId);
    return response.success(res, 'Current user access', {
        ...req.context, subscription: { status, accessAllowed, endsAt, daysRemaining }
    });
};

exports.logout = async (req, res) => {
    await auth.logout(res.locals.verifiedIdentity);
    return response.success(res, 'Logged out');
};
