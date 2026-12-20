const service = require('./return.service');
const validate = require('./return.validation');
const response = require('../../shared/responses/api.response');

module.exports = sale => ({
    list: async (req, res) => response.success(res, 'Returns retrieved',
        await service.list(req.context, sale, validate.query(req.query))),
    get: async (req, res) => response.success(res, 'Return retrieved',
        await service.get(req.context, sale, validate.id(req.params.id))),
    create: async (req, res) => response.success(res, 'Return request recorded',
        await service.create(req.context, sale, validate.create(req.body, sale)), 201),
    change: action => async (req, res) => response.success(res, 'Return updated',
        await service.change(req.context, sale, validate.id(req.params.id), action, validate.action(action, req.body)))
});
