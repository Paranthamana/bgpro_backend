const service = require('./subscription.service');
const response = require('../../shared/responses/api.response');

exports.current = async (req, res) => response.success(res, 'Subscription status',
    await service.current(req.context.businessId));

exports.plans = async (req, res) => response.success(res, 'Available plans', await service.plans());

exports.support = (req, res) => {
    const email = process.env.SUPPORT_EMAIL?.trim() || null;
    return response.success(res, 'Support contact', { email });
};
