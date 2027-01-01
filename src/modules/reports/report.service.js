const AppError = require('../../shared/errors/app.error');
const repo = require('./report.repository');
const accounts = require('../accounts/account.service');
const inventory = require('../inventory/inventory.service');
const { scaled, fixed } = require('../accounts/account.money');

exports.overview = (context, days) => repo.overview(context, days);

exports.read = async (context, type, filters) => {
    const can = code => context.permissions.includes(code);
    const own = !can('reports.view');
    if (own && (type !== 'sales' || !can('reports.view_own'))) throw new AppError('PERMISSION_DENIED');
    if (filters.format === 'csv' && !can('reports.export')) throw new AppError('PERMISSION_DENIED');
    const { page, limit, from, to, group } = filters;
    const meta = { branchId: context.branchId, scope: own ? 'own' : 'branch', from, to };
    if (type === 'stock' || type === 'low-stock') return inventory.list(context, filters, type === 'stock' ? 'stock' : 'low');
    if (type === 'profit-loss') return { ...meta, ...await accounts.read(context, 'profit', filters) };
    if (type === 'dashboard') return { ...meta, ...await repo.dashboard(context, filters) };
    let rows;
    if (type === 'gst') {
        rows = await repo.gst(context, filters);
        for (const row of rows) row.difference = fixed(scaled(row.outputGst) - scaled(row.inputGst));
    } else if (type.endsWith('-outstanding')) {
        rows = await repo.outstanding(context, filters, type === 'customer-outstanding');
    } else {
        rows = await repo.activity(context, filters, type, own);
    }
    if (['sales', 'purchases', 'gst'].includes(type)) meta.group = group;
    return { ...meta, page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit) };
};
