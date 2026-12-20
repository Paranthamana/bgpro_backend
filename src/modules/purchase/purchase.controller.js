const service = require('./purchase.service');
const validate = require('./purchase.validation');
const response = require('../../shared/responses/api.response');

exports.list = async (req, res) => {
    const data = await service.list(req.context, validate.query(req.query));
    return response.success(res, 'Purchase history retrieved', data);
};
exports.get = async (req, res) => {
    const data = await service.get(req.context, validate.id(req.params.id));
    return response.success(res, 'Purchase retrieved', data);
};
exports.save = editing => async (req, res) => {
    const id = editing ? validate.id(req.params.id) : null;
    const data = await service.save(req.context, id, validate.draft(req.body, editing));
    return response.success(res, editing ? 'Purchase draft updated' : 'Purchase draft created', data, editing ? 200 : 201);
};
exports.change = action => async (req, res) => {
    const data = await service.change(req.context, validate.id(req.params.id), action,
        validate.action(req.body, action === 'payment'));
    return response.success(res, 'Purchase updated', data);
};
