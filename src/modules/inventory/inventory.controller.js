const service = require('./inventory.service');
const validate = require('./inventory.validation');
const response = require('../../shared/responses/api.response');

exports.destinations = async (req, res) =>
    response.success(res, 'Transfer destinations retrieved', await service.destinations(req.context));

exports.list = mode => async (req, res) => {
    const data = await service.list(req.context, validate.query(req.query), mode);
    return response.success(res, 'Inventory retrieved', data);
};

exports.record = action => async (req, res) => {
    const data = await service.record(req.context, validate.entry(req.body, action));
    return response.success(res, 'Stock movement recorded', data);
};
