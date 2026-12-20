const service = require('./measurement.service');
const validate = require('./measurement.validation');
const response = require('../../shared/responses/api.response');

module.exports = kind => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const input = validate(kind, req.body);
    const data = await service.preview(req.context, kind, input);
    return response.success(res, 'Measurement preview calculated', data);
};
