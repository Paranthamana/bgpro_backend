const audit = require('../audit/audit.repository');
const repo = require('./purchase.repository');
const journal = require('../accounts/account.journal');
const buildDocument = require('../billing/invoice.document');
const AppError = require('../../shared/errors/app.error');
const { calculate, fixed } = require('./purchase.calculate');

function checkTax(context, mode) {
    const feature = mode === 'NON_GST' ? 'NON_GST_BILLING' : 'GST_BILLING';
    if (!context.features.includes(feature)) throw new AppError('FEATURE_DISABLED');
}

function checkPayment(context) {
    if (!context.features.includes('ACCOUNTS')) throw new AppError('FEATURE_DISABLED');
    if (!context.permissions.includes('accounts.post')) throw new AppError('PERMISSION_DENIED');
}

async function references(store, input) {
    const supplier = await store.supplier(input.supplierId);
    if (!supplier) throw new AppError('INVALID_PURCHASE_REFERENCE');
    const products = await store.products([...new Set(input.items.map(item => item.productId))]);
    const map = new Map(products.map(row => [row.id, row]));
    for (const item of input.items) {
        const product = map.get(item.productId);
        if (!product || (item.unitId && item.unitId !== product.unitId)) {
            throw new AppError('INVALID_PURCHASE_REFERENCE');
        }
        const fractional = typeof item.quantity === 'bigint'
            ? item.quantity % 1000000n !== 0n : !item.quantity.endsWith('.000000');
        if (product.dimension === 'COUNT' && fractional) throw new AppError('INVALID_PURCHASE');
    }
    return { supplier, products: map };
}

exports.list = (context, query) => repo.read(context, async store => {
    const rows = await store.list(query);
    const { page, limit } = query;
    return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit) };
});

exports.get = (context, id) => repo.read(context, store => store.get(id));

function checkDraft(row, version) {
    if (row.status !== 'DRAFT' || row.version !== version) throw new AppError('PURCHASE_CONFLICT');
}

exports.save = async (context, id, input) => {
    checkTax(context, input.taxMode);
    if (input.paid) checkPayment(context);
    const { header, items } = calculate(input);
    header.initial_payment_method = input.paymentMethod;
    try {
        return await repo.write(context, async store => {
            if (id) {
                const current = await store.get(id, true);
                checkDraft(current, input.version);
                if (money(current.paidAmount)) checkPayment(context);
            }
            const { supplier, products } = await references(store, input);
            header.supplier_name = supplier.name;
            header.supplier_gstin = supplier.gstin;
            for (const item of items) {
                const product = products.get(item.product_id);
                Object.assign(item, { product_name: product.name, unit_id: product.unitId, unit_code: product.code });
            }
            header.invoice_details = null;
            if (input.details) {
                const { credit_limit, opening_balance, ...seller } = supplier;
                const lines = items.map((item, i) => ({ ...item,
                    product_name: input.items[i].description || item.product_name,
                    hsn_code: input.items[i].hsnCode || products.get(item.product_id).hsn_code }));
                header.invoice_details = JSON.stringify(buildDocument(input, header, lines, seller, await store.company()));
            }
            const saved = await store.save(id, header, items);
            await audit.record(store.trx, context, id ? 'PURCHASE_UPDATED' : 'PURCHASE_CREATED',
                'PURCHASE', saved.id, { version: saved.version, status: saved.status });
            return saved;
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('DUPLICATE_PURCHASE');
        throw error;
    }
};

// MySQL returns DECIMAL(19,4) as fixed-scale strings, including negative supplier openings.
const money = str => BigInt(str.replace('.', ''));

exports.change = (context, id, action, input) => repo.write(context, async store => {
    const row = await store.get(id, true);
    if (action === 'payment') {
        checkPayment(context);
        if (row.status !== 'RECEIVED' || row.version !== input.version) throw new AppError('PURCHASE_CONFLICT');
        if (input.paid <= money(row.paidAmount) || input.paid > money(row.paidAmount) + money(row.balance)) {
            throw new AppError('INVALID_PURCHASE');
        }
        await journal.pay(store.trx, context, row, input.paymentMethod, input.paid - money(row.paidAmount));
        await store.update(id, { paid_amount: fixed(input.paid) });
    } else {
        checkDraft(row, input.version);
        if (action === 'receive') {
            if (money(row.paidAmount)) checkPayment(context);
            checkTax(context, row.taxMode);
            const { supplier, products } = await references(store, row);
            const due = money(row.balance);
            if (due && supplier.credit_limit !== null) {
                const outstanding = money(await store.outstanding(row.supplierId)) - money(supplier.opening_balance);
                if (outstanding + due > money(supplier.credit_limit)) throw new AppError('PURCHASE_CREDIT_LIMIT');
            }
            await store.receive(row, products);
            if (money(row.paidAmount) && !row.initialPaymentMethod) throw new AppError('INVALID_PURCHASE');
            await journal.receive(store.trx, context, row, row.initialPaymentMethod);
            await store.update(id, { status: 'RECEIVED' });
        } else {
            await store.update(id, { status: 'CANCELLED' });
        }
    }
    const saved = await store.get(id);
    const event = { receive: 'PURCHASE_RECEIVED', cancel: 'PURCHASE_CANCELLED', payment: 'PURCHASE_PAYMENT' };
    await audit.record(store.trx, context, event[action], 'PURCHASE', id, {
        version: saved.version, status: saved.status, method: action === 'receive' ? row.initialPaymentMethod : input.paymentMethod
    });
    return saved;
});
