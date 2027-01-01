const AppError = require('../../shared/errors/app.error');
const accounts = require('../accounts/account.validation');
const invalid = () => { throw new AppError('INVALID_REPORT_INPUT'); };

exports.days = ({ days = '1', ...extra }) => {
    if (Object.keys(extra).length || !['1', '7', '30'].includes(days)) invalid();
    return Number(days);
};

exports.query = (type, query) => {
    const allowed = ['format'];
    if (!['dashboard', 'profit-loss'].includes(type)) allowed.push('page', 'limit');
    if (!['stock', 'low-stock'].includes(type)) {
        allowed.push('to');
        if (!type.endsWith('-outstanding')) allowed.push('from');
    }
    if (['sales', 'purchases', 'gst'].includes(type)) allowed.push('group');
    if (Object.keys(query).some(key => !allowed.includes(key))) invalid();
    const { group = 'day', format = 'json' } = query;
    if (!['day', 'month', 'year'].includes(group) || !['json', 'csv'].includes(format)) invalid();
    try {
        const { page, limit, from, to } = accounts.query(query);
        return { page, limit, from, to, group, format };
    } catch (error) {
        if (error.code === 'INVALID_ACCOUNT_INPUT') invalid();
        throw error;
    }
};
