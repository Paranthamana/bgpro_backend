const { isDeepStrictEqual } = require('node:util');
const audit = require('../audit/audit.repository');
const repo = require('./return.repository');
const { calculate } = require('./return.calculate');
const inventory = require('../inventory/inventory.service');
const journal = require('../accounts/account.journal');
const AppError = require('../../shared/errors/app.error');

exports.list = (context, sale, filters) => repo.read(context, sale, store => store.list(filters));
exports.get = (context, sale, id) => repo.read(context, sale, store => store.get(id));

exports.create = async (context, sale, input) => {
    try {
        return await repo.write(context, sale, async store => {
            const existing = await store.replay(input.requestId);
            if (existing) {
                const items = existing.items.map(({ line, quantity, damaged }) => ({ line, quantity, damaged }));
                if (input.sourceId !== existing.sourceId || input.reason !== existing.reason
                    || !isDeepStrictEqual(items, input.items)) throw new AppError('RETURN_CONFLICT');
                return existing;
            }
            const source = await store.source(input.sourceId);
            const history = await store.history(input.sourceId);
            const row = await store.create(input, calculate(source, input.items, history));
            await audit.record(store.trx, context, 'RETURN_REQUESTED', sale ? 'SALE_RETURN' : 'PURCHASE_RETURN',
                row.id, { sourceId: row.sourceId });
            return row;
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('RETURN_CONFLICT');
        throw error;
    }
};

exports.change = (context, sale, id, action, method) => repo.write(context, sale, async store => {
    const row = await store.get(id);
    if (action === 'refund') {
        if (!context.features.includes('ACCOUNTS')) throw new AppError('FEATURE_DISABLED');
        if (row.status !== 'APPROVED' || row.refundAmount === '0.0000'
            || (row.refundMethod && row.refundMethod !== method)) throw new AppError('RETURN_CONFLICT');
        if (row.refundMethod) return row;
        await journal.refund(store.trx, context, sale, row, method);
        await store.refund(id, method);
    } else if (action === 'cancel') {
        if (row.status === 'APPROVED') throw new AppError('RETURN_CONFLICT');
        if (row.status === 'CANCELLED') return row;
        await store.cancel(id);
    } else {
        if (row.status === 'APPROVED') return row;
        if (row.status !== 'PENDING') throw new AppError('RETURN_CONFLICT');
        const source = await store.source(row.sourceId);
        const history = await store.history(row.sourceId);
        const calculated = calculate(source, row.items, history);
        const movements = calculated.items.filter(item => !item.damaged && source.lines[item.line - 1].tracked)
            .map(item => ({ ...item, unitId: source.lines[item.line - 1].unitId }));
        await inventory.postReturn(store.trx, context, sale, id, movements);
        await store.approve(row, calculated);
        await journal.approveReturn(store.trx, context, sale, row, calculated, history, source);
    }
    const event = { approve: 'RETURN_APPROVED', cancel: 'RETURN_CANCELLED', refund: 'REFUND_RECORDED' };
    await audit.record(store.trx, context, event[action], sale ? 'SALE_RETURN' : 'PURCHASE_RETURN',
        id, { sourceId: row.sourceId, method });
    return store.get(id);
});
