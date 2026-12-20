const AppError = require('../../shared/errors/app.error');
const audit = require('../audit/audit.repository');
const repo = require('./account.repository');
const journal = require('./account.journal');
const { fixed, scaled } = require('./account.money');

function requireGrant(context, code) {
    if (!context.permissions.includes(code)) throw new AppError('PERMISSION_DENIED');
}

function posting(voucher) {
    const { method, destination, amount } = voucher;
    switch (voucher.kind) {
        case 'INCOME': return [method, 'OTHER_INCOME', amount];
        case 'EXPENSE': return ['EXPENSES', method, amount];
        case 'OPENING': return [method, 'OPENING_EQUITY', amount];
        case 'TRANSFER': return [destination, method, amount];
        default: throw new AppError('INVALID_ACCOUNT_INPUT');
    }
}

async function post(store, context, voucher, reverse = false) {
    const [debit, credit, amount] = posting(voucher);
    const line = reverse ? [credit, debit, amount] : [debit, credit, amount];
    const event = (reverse ? 'reversal:' : 'voucher:') + voucher.id;
    await journal.post(store.trx, context, event, [line], {}, voucher.memo);
}

exports.add = (context, input) => repo.write(context, async store => {
    const expense = input.kind === 'EXPENSE';
    requireGrant(context, expense ? 'expenses.create' : 'accounts.post');
    const existing = await store.replay(input.requestId);
    if (existing) {
        if (Object.keys(input).some(key => key !== 'requestId' && existing[key] !== input[key])) {
            throw new AppError('ACCOUNT_CONFLICT');
        }
        return existing;
    }
    if (input.kind === 'OPENING' && await store.started(input.method)) throw new AppError('ACCOUNT_CONFLICT');
    const voucher = await store.add(input, expense);
    if (!expense) await post(store, context, voucher);
    await audit.record(store.trx, context, expense ? 'EXPENSE_REQUESTED' : 'VOUCHER_POSTED',
        'VOUCHER', voucher.id, { kind: voucher.kind, method: voucher.method });
    return voucher;
});

exports.decide = (context, id, action, reason) => repo.write(context, async store => {
    const voucher = await store.voucher(id);
    if (!voucher) throw new AppError('VOUCHER_NOT_FOUND');
    const status = { approve: 'POSTED', cancel: 'CANCELLED', reverse: 'REVERSED' }[action];
    if (action !== 'reverse' && voucher.kind !== 'EXPENSE') throw new AppError('ACCOUNT_CONFLICT');
    if (voucher.status === status) return voucher;
    if (voucher.status !== (action === 'reverse' ? 'POSTED' : 'PENDING')) throw new AppError('ACCOUNT_CONFLICT');
    if (action !== 'cancel') await post(store, context, voucher, action === 'reverse');
    await store.decide(id, status, reason);
    const event = { approve: 'EXPENSE_APPROVED', cancel: 'EXPENSE_CANCELLED', reverse: 'VOUCHER_REVERSED' };
    await audit.record(store.trx, context, event[action], 'VOUCHER', id, { kind: voucher.kind, status });
    return store.voucher(id);
});

exports.close = (context, input) => repo.write(context, async store => {
    const previous = await store.closing(input.requestId);
    if (previous) {
        if (previous.counted !== input.counted) throw new AppError('ACCOUNT_CONFLICT');
        return previous;
    }
    const drawer = await store.drawer();
    if (drawer.closing) throw new AppError('CASH_DAY_CLOSED');
    const closing = await store.close(input, drawer);
    await audit.record(store.trx, context, 'CASH_CLOSED', 'CASH_CLOSING', closing.id);
    return closing;
});

exports.reopen = (context, id, reason) => repo.write(context, async store => {
    const row = await store.active(await journal.today(store.trx, context));
    if (!row || row.id !== id) throw new AppError('ACCOUNT_CONFLICT');
    await audit.record(store.trx, context, 'CASH_REOPENED', 'CASH_CLOSING', id);
    return store.reopen(id, reason);
});

exports.party = (context, customer, id, filters) => repo.read(context, async store => {
    const row = await store.party(customer, id, filters);
    if (!row) throw new AppError('PARTY_NOT_FOUND');
    return row;
});

exports.read = (context, action, filters) => repo.read(context, async store => {
    if (action === 'profit') {
        const totals = await store.totals({ from: filters.from, to: filters.to });
        const sales = -(totals.SALES || 0n) - (totals.SALES_RETURNS || 0n);
        const cost = totals.COST_OF_SALES || 0n;
        const expenses = (totals.EXPENSES || 0n) + (totals.DAMAGE || 0n) + (totals.FREIGHT || 0n);
        const income = -(totals.OTHER_INCOME || 0n);
        const variance = -(totals.STOCK_VARIANCE || 0n);
        const rounding = -(totals.ROUNDING || 0n);
        const missing = await store.missingCosts(filters);
        return { netSales: fixed(sales), recordedCostOfSales: fixed(cost), expenses: fixed(expenses),
            otherIncome: fixed(income), rounding: fixed(rounding), stockVariance: fixed(variance),
            invoicesMissingCost: missing.sales, eventsMissingCost: missing.events,
            grossProfit: missing.sales || missing.returns ? null : fixed(sales - cost),
            netProfit: missing.events ? null : fixed(sales - cost + income + rounding + variance - expenses) };
    }
    if (action === 'balances') {
        const totals = await store.totals({ to: filters.to });
        return Object.fromEntries(['CASH','BANK','UPI','CARD'].map(key => [key, fixed(totals[key] || 0n)]));
    }
    return store[action](filters);
});
