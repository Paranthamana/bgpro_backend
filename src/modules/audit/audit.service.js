const repo = require('./audit.repository');
const AppError = require('../../shared/errors/app.error');

exports.list = async (context, filters) => {
    if (!context.isOwner && !context.branchId) throw new AppError('BRANCH_ACCESS_DENIED');
    if (filters.format === 'csv' && !context.permissions.includes('audit_logs.export')) {
        throw new AppError('PERMISSION_DENIED');
    }
    const rows = await repo.list(context, filters);
    const items = rows.slice(0, filters.limit);
    return { items, nextBefore: rows.length > items.length ? items.at(-1).id : null };
};
