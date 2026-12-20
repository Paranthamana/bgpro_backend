const service = require('./employee.service');
const validate = require('./employee.validation');
const response = require('../../shared/responses/api.response');

exports.list = async (req, res) => response.success(res, 'Employees retrieved',
    await service.list(req.context, validate.page(req.query)));

exports.get = async (req, res) => response.success(res, 'Employee retrieved',
    await service.get(req.context, validate.id(req.params.id)));

exports.create = async (req, res) => response.success(res, 'Employee created',
    await service.create(req.context, validate.profile(req.body, true)), 201);

exports.update = async (req, res) => response.success(res, 'Employee updated',
    await service.update(req.context, validate.id(req.params.id), validate.profile(req.body)));

exports.transfer = async (req, res) => response.success(res, 'Employee branch updated',
    await service.transfer(req.context, validate.id(req.params.id), validate.transfer(req.body)));

exports.status = status => async (req, res) => {
    validate.status(req.body);
    const employee = await service.status(req.context, validate.id(req.params.id), status);
    return response.success(res, 'Employee status updated', employee);
};

exports.reset = async (req, res) => {
    await service.reset(req.context, validate.id(req.params.id), validate.reset(req.body));
    return response.success(res, 'Employee password reset. Sign in again.');
};

exports.activity = async (req, res) => response.success(res, 'Employee login activity',
    await service.activity(req.context, validate.id(req.params.id), validate.page(req.query)));
