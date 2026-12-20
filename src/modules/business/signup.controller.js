const service = require('./signup.service');
const validation = require('./signup.validation');
const response = require('../../shared/responses/api.response');

exports.request = async (req, res) => {
    await service.request(validation.email(req.body));
    return response.success(res, 'If eligible, you will receive a signup code.', null, 202);
};

exports.verify = async (req, res) => {
    const data = await service.verify(validation.email(req.body), req.body.code);
    return response.success(res, 'Email verified', data);
};

exports.register = async (req, res) => {
    const result = await service.register(validation.registration(req.body));
    return response.success(res, 'Business registered. Sign in to continue.', result, 201);
};
