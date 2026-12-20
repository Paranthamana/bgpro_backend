const service = require('./audit.service');
const validate = require('./audit.validation');
const response = require('../../shared/responses/api.response');

exports.list = async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const filters = validate.query(req.query);
    const data = await service.list(req.context, filters);
    if (filters.format === 'json') return response.success(res, 'Audit history retrieved', data);
    if (data.nextBefore) res.set('X-Next-Before', data.nextBefore);
    res.set('Access-Control-Expose-Headers', 'X-Next-Before, Content-Disposition');
    const columns = ['id', 'createdAt', 'branchId', 'actorId', 'action', 'entity', 'entityId', 'details'];
    const lines = data.items.map(row => {
        const values = { ...row, createdAt: row.createdAt.toISOString(), details: JSON.stringify(row.details) };
        return columns.map(key => '"' + String(values[key] ?? '').replaceAll('"', '""') + '"').join(',');
    });
    return res.attachment('audit-logs.csv').type('text/csv')
        .send('\uFEFF' + [columns.join(','), ...lines].join('\r\n') + '\r\n');
};
