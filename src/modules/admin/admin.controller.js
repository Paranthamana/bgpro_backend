const service = require('./admin.service');
const auth = require('./admin-auth.service');
const validate = require('./admin.validation');
const response = require('../../shared/responses/api.response');

exports.login = async (req, res) =>
    response.success(res, 'Administrator signed in', await auth.login(validate.credentials(req.body)));

exports.me = (req, res) => {
    const { id, email, expiresAt } = res.locals.superAdmin;
    return response.success(res, 'Administrator session', { id, email, expiresAt });
};

exports.logout = async (req, res) => {
    await auth.logout(res.locals.superAdmin);
    return response.success(res, 'Administrator signed out');
};

exports.dashboard = async (req, res) => response.success(res, 'Dashboard', await service.dashboard());

exports.list = resource => async (req, res) =>
    response.success(res, 'Records retrieved', await service[resource](validate.page(req.query)));

exports.business = async (req, res) =>
    response.success(res, 'Business details', await service.business(validate.id(req.params.id)));

exports.plan = async (req, res) => {
    const id = req.params.id ? validate.id(req.params.id) : null;
    const data = await service.plan(res.locals.superAdmin.id, id, validate.plan(req.body, !id));
    return response.success(res, 'Plan saved', data, id ? 200 : 201);
};

exports.status = async (req, res) => {
    const data = await service.status(res.locals.superAdmin.id, validate.id(req.params.id), validate.status(req.body));
    return response.success(res, 'Business status saved', data);
};

exports.feature = async (req, res) => {
    const input = validate.feature(req.params.code, req.body);
    const data = await service.feature(res.locals.superAdmin.id, validate.id(req.params.id), input);
    return response.success(res, 'Feature saved', data);
};

exports.period = trial => async (req, res) => {
    const input = validate.period(req.body, trial, req.get('Idempotency-Key'));
    const data = await service.period(res.locals.superAdmin.id, validate.id(req.params.id), input);
    return response.success(res, 'Subscription updated', data);
};
