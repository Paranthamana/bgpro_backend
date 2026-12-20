const service = require('./role.service');
const validate = require('./role.validation');
const response = require('../../shared/responses/api.response');

exports.catalogue = async (req, res) =>
    response.success(res, 'Permissions retrieved', await service.catalogue(req.context));

exports.list = async (req, res) =>
    response.success(res, 'Roles retrieved', await service.list(req.context));

exports.get = async (req, res) =>
    response.success(res, 'Role retrieved', await service.get(req.context, validate.id(req.params.id)));

exports.create = async (req, res) => {
    const role = await service.create(req.context, validate.details(req.body, true));
    return response.success(res, 'Role created', role, 201);
};

exports.update = async (req, res) => {
    const role = await service.update(req.context, validate.id(req.params.id), validate.details(req.body));
    return response.success(res, 'Role updated', role);
};

exports.status = active => async (req, res) => {
    validate.noFields(req.body);
    const role = await service.update(req.context, validate.id(req.params.id), { is_active: active });
    return response.success(res, active ? 'Role activated' : 'Role deactivated', role);
};

exports.permissions = async (req, res) => {
    const role = await service.setPermissions(req.context, validate.id(req.params.id), validate.permissions(req.body));
    return response.success(res, 'Role permissions updated', role);
};

exports.userRoles = async (req, res) => {
    const roles = await service.userRoles(req.context, validate.id(req.params.userId));
    return response.success(res, 'Assigned roles retrieved', roles);
};

exports.assign = async (req, res) => {
    const roles = await service.assign(req.context, validate.id(req.params.userId), validate.roleIds(req.body));
    return response.success(res, 'User roles updated', roles);
};
