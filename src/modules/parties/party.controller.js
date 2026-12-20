const service = require('./party.service');
const validate = require('./party.validation');
const response = require('../../shared/responses/api.response');

module.exports = (resource, label) => ({
    async list(req, res) {
        const data = await service.list(req.context, resource, validate.query(req.query));
        return response.success(res, label + ' list retrieved', data);
    },
    async get(req, res) {
        const data = await service.get(req.context, resource, validate.id(req.params.id));
        return response.success(res, label + ' retrieved', data);
    },
    async create(req, res) {
        const values = validate.details(req.body, true);
        const data = await service.save(req.context, resource, null, values);
        return response.success(res, label + ' created', data, 201);
    },
    async update(req, res) {
        const values = validate.details(req.body, false);
        const data = await service.save(req.context, resource, validate.id(req.params.id), values);
        return response.success(res, label + ' updated', data);
    },
    status: active => async (req, res) => {
        validate.empty(req.body);
        const data = await service.save(req.context, resource, validate.id(req.params.id), { is_active: active });
        return response.success(res, label + (active ? ' activated' : ' deactivated'), data);
    }
});
