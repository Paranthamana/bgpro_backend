const { isDeepStrictEqual } = require('node:util');
const AppError = require('../../shared/errors/app.error');
const invoice = require('./invoice.service');
const records = require('./invoice.repository');
const audit = require('../audit/audit.repository');
const repo = require('./sales.repository');
const journal = require('../accounts/account.journal');

const money = value => BigInt(value.replace('.', ''));
function fixed(n) {
    const digits = (n < 0n ? -n : n).toString().padStart(5, '0');
    return (n < 0n ? '-' : '') + digits.slice(0, -4) + '.' + digits.slice(-4);
}
const sum = lines => lines.reduce((n, line) => n + money(line.amount), 0n);

function checkSplit(context, lines) {
    if (lines.length > 1 && !context.features.includes('SPLIT_PAYMENT')) throw new AppError('FEATURE_DISABLED');
}

function match(previous, current) {
    if (!isDeepStrictEqual(previous, current)) throw new AppError('BILLING_REQUEST_CONFLICT');
}

async function authorizeCredit(context, store, cart, credit) {
    if (!context.features.includes('CREDIT_SALES')) throw new AppError('FEATURE_DISABLED');
    const customer = await store.customer(cart.customerId, true);
    if (customer.credit_limit === null || !money(customer.credit_limit)
        || money(customer.opening_balance) + money(customer.outstanding) + credit > money(customer.credit_limit)) {
        throw new AppError('CUSTOMER_CREDIT_LIMIT');
    }
    const due = new Date(cart.invoiceDate);
    due.setUTCDate(due.getUTCDate() + customer.credit_days);
    if (due.getUTCFullYear() > 9999) throw new AppError('INVALID_INVOICE');
    return due.toISOString().slice(0, 10);
}

async function held(store, id) {
    const row = await store.hold(id);
    if (!row) throw new AppError('HOLD_NOT_FOUND');
    if (row.status !== 'HELD') throw new AppError('HOLD_CLOSED');
    return row;
}

exports.preview = (context, input) => repo.read(context, async store => {
    const { document } = await invoice.compose(store.trx, context, input);
    return { preview: true, ...document };
});

exports.checkout = async (context, input) => {
    try {
        return await repo.write(context, async store => {
            const { requestId, payments, holdId } = input;
            const previous = await store.replay(requestId);
            if (previous) {
                match(previous.payload, input);
                return store.get(previous.id);
            }
            const source = holdId ? (await held(store, holdId)).cart : input.cart;
            const cart = { ...source, invoiceNumber: source.invoiceNumber || await store.number(source.invoiceDate) };
            const { document, products } = await invoice.compose(store.trx, context, cart);
            checkSplit(context, payments);
            if (sum(payments) !== money(document.total)) throw new AppError('INVALID_PAYMENT');
            const received = payments.filter(line => line.method !== 'CREDIT');
            const credit = money(document.total) - sum(received);
            const due = credit ? await authorizeCredit(context, store, cart, credit) : null;
            const id = await records.save(store.trx, context, cart, document, products, {
                checkout_key: requestId, checkout_payload: JSON.stringify(input),
                paid_amount: fixed(sum(received)), due_date: due
            });
            await store.payments(id, requestId, 'CHECKOUT', received);
            await journal.sale(store.trx, context, id, cart.customerId, document, received);
            await journal.saleCost(store.trx, context, id, document, products);
            if (holdId) await store.finish(holdId, id);
            await audit.record(store.trx, context, 'SALE_CREATED', 'INVOICE', id, { holdId });
            return store.get(id);
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('DUPLICATE_INVOICE');
        throw error;
    }
};

exports.collect = (context, id, { requestId, payments }) => repo.write(context, async store => {
    if (!context.features.includes('ACCOUNTS')) throw new AppError('FEATURE_DISABLED');
    const row = await store.get(id);
    const previous = await store.collection(id, requestId);
    if (previous.length) {
        match(previous, payments);
        return row;
    }
    checkSplit(context, payments);
    if (row.balance === null || sum(payments) > money(row.balance)) throw new AppError('INVALID_PAYMENT');
    await store.payments(id, requestId, 'COLLECTION', payments);
    await journal.collect(store.trx, context, id, requestId, payments);
    await audit.record(store.trx, context, 'SALE_COLLECTION', 'INVOICE', id, { method: payments.map(p => p.method) });
    await store.updatePaid(id, fixed(money(row.paidAmount) + sum(payments)));
    return store.get(id);
});

exports.get = (context, id) => repo.read(context, store => store.get(id));
exports.balance = (context, customerId) => repo.read(context, async store => {
    if (!context.features.includes('ACCOUNTS')) throw new AppError('FEATURE_DISABLED');
    const row = await store.customer(customerId);
    return { customerId, openingBalance: row.opening_balance, invoiceBalance: row.outstanding,
        outstanding: fixed(money(row.opening_balance) + money(row.outstanding)), creditLimit: row.credit_limit };
});

exports.list = (context, filters, holds) => repo.read(context, async store => {
    const rows = await (holds ? store.heldList(filters) : store.list(filters));
    const { page, limit } = filters;
    return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit) };
});

exports.hold = (context, input) => repo.write(context, async store => {
    const previous = await store.hold(null, input.requestId);
    if (previous) {
        match(previous.cart, input.cart);
        return previous;
    }
    await invoice.compose(store.trx, context, input.cart);
    await store.addHold(input);
    const hold = await store.hold(null, input.requestId);
    await audit.record(store.trx, context, 'SALE_HELD', 'HOLD', hold.id);
    return hold;
});

exports.resume = (context, id) => repo.read(context, async store => {
    const row = await held(store, id);
    const { document } = await invoice.compose(store.trx, context, row.cart);
    return { ...row, preview: document };
});

exports.cancel = (context, id) => repo.write(context, async store => {
    await held(store, id);
    await store.finish(id, null);
    await audit.record(store.trx, context, 'HOLD_CANCELLED', 'HOLD', id);
    return { id, status: 'CANCELLED' };
});
