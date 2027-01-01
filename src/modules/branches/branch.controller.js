const service = require('./branch.service');
const validation = require('./branch.validation');
const response = require('../../shared/responses/api.response');
const AppError = require('../../shared/errors/app.error');

exports.list = async (req, res) => {
    const items = await service.list(req.context);
    const data = req.query.withAccess === '1' ? { items, canCreate: service.canCreate(req.context) } : items;
    return response.success(res, 'Branches retrieved', data);
};

exports.get = async (req, res) =>
    response.success(res, 'Branch retrieved', await service.get(req.context, validation.id(req.params.id)));

exports.create = async (req, res) => {
    const branch = await service.create(req.context, validation.details(req.body, true));
    return response.success(res, 'Branch created', branch, 201);
};

exports.update = async (req, res) => {
    const branch = await service.update(req.context, validation.id(req.params.id), validation.details(req.body));
    return response.success(res, 'Branch updated', branch);
};

exports.status = status => async (req, res) => {
    if (req.body && Object.keys(req.body).length) throw new AppError('INVALID_BRANCH');
    const branch = await service.setStatus(req.context, validation.id(req.params.id), status);
    return response.success(res, status === 'ACTIVE' ? 'Branch activated' : 'Branch deactivated', branch);
};
