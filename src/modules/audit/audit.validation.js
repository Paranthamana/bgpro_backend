const AppError = require('../../shared/errors/app.error');
const common = require('../accounts/account.validation');
const invalid = () => { throw new AppError('INVALID_AUDIT_FILTER'); };

exports.query = input => {
    const allowed = ['actorId', 'entityId', 'entity', 'action', 'from', 'to', 'before', 'limit', 'format'];
    if (Object.keys(input).some(key => !allowed.includes(key))) invalid();
    const { entity, action, format = 'json' } = input;
    if (!['json','csv'].includes(format) || (input.entityId !== undefined && !entity)) invalid();
    for (const [value, max] of [[entity, 32], [action, 64]]) {
        if (value !== undefined && (typeof value !== 'string' || value.length > max || !/^[A-Z][A-Z_]*$/.test(value))) invalid();
    }
    try {
        for (const key of ['actorId','entityId','before']) if (input[key] !== undefined) common.id(input[key]);
        const { limit, from, to } = common.query(input);
        return { ...input, limit, from, to, format };
    } catch (error) {
        if (error.code === 'INVALID_ACCOUNT_INPUT') invalid();
        throw error;
    }
};
