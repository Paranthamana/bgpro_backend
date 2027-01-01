const response = require('../../shared/responses/api.response');
const validate = require('./report.validation');
const service = require('./report.service');
const csv = require('./report.csv');

exports.overview = async (req, res) => response.success(res, 'Dashboard retrieved',
    await service.overview(req.context, validate.days(req.query)));

exports.read = type => async (req, res) => {
    const filters = validate.query(type, req.query);
    const data = await service.read(req.context, type, filters);
    if (filters.format === 'csv') {
        res.set('Access-Control-Expose-Headers', 'X-Has-More, Content-Disposition');
        res.set('X-Has-More', String(Boolean(data.hasMore)));
        return res.attachment(type + '-' + filters.page + '.csv').type('text/csv').send(csv(type, data));
    }
    return response.success(res, 'Report retrieved', data);
};
