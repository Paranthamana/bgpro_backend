const AppError = require('../../shared/errors/app.error');
const { scaled, fixed, round } = require('./account.money');

// Use the business's local posting day, independent of invoice dates and client clocks.
const days = new WeakMap();
async function today(trx, context) {
    if (!days.has(trx)) {
        const business = await trx('businesses').where('id', context.businessId).first('timezone');
        const local = new Intl.DateTimeFormat('sv-SE', { timeZone: business.timezone,
            year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        days.set(trx, local);
    }
    return days.get(trx);
}

async function post(trx, context, event, lines, party = {}, memo = null) {
    const business_id = context.businessId;
    const branch_id = context.branchId;
    const business_date = await today(trx, context);
    const entries = [];
    for (const [debit, credit, amount] of lines) {
        const n = typeof amount === 'bigint' ? amount : scaled(amount);
        if (!n) continue;
        entries.push({ business_id, branch_id, business_date, event_key: event,
            line_no: entries.length + 1, ...party, memo, created_by: context.userId,
            debit: n > 0n ? debit : credit, credit: n > 0n ? credit : debit,
            amount: fixed(n > 0n ? n : -n) });
    }
    if (!entries.length) return;
    if (entries.some(e => e.debit === 'CASH' || e.credit === 'CASH')) {
        const close = await trx('cash_closings').where({ business_id, branch_id, active_date: business_date }).first('id');
        if (close) throw new AppError('CASH_DAY_CLOSED');
    }
    await trx('account_entries').insert(entries);
}

exports.today = today;
exports.post = post;

async function missing(trx, context, event, products) {
    if (!products.length) return;
    const day = await today(trx, context);
    await trx('account_cost_gaps').insert([...new Set(products)].map(product_id => ({
        business_id: context.businessId, branch_id: context.branchId, business_date: day,
        event_key: event, product_id
    })));
}

exports.movement = async (trx, context, product, input, quantity) => {
    const { kind, destination, requestId, productId, reason } = input;
    const event = 'stock:' + requestId;
    if (product.purchasePrice == null) {
        if (['DAMAGE','DECREASE','INCREASE'].includes(kind)) await missing(trx, context, event, [productId]);
        return;
    }
    const amount = round(scaled(product.purchasePrice) * quantity, 1000000n);
    const contra = { OPENING: 'OPENING_EQUITY', DAMAGE: 'DAMAGE', INCREASE: 'STOCK_VARIANCE',
        DECREASE: 'STOCK_VARIANCE', TRANSFER_OUT: 'INTERBRANCH' }[kind];
    const sign = ['OPENING', 'INCREASE'].includes(kind) ? 1n : -1n;
    await post(trx, context, event, [['INVENTORY', contra, sign * amount]], {}, reason);
    if (destination) await post(trx, { ...context, branchId: destination },
        'transfer-in:' + context.branchId + ':' + requestId, [['INVENTORY', 'INTERBRANCH', amount]], {}, reason);
};

exports.sale = (trx, context, id, customerId, doc, received) => post(trx, context, 'sale:' + id, [
    ['RECEIVABLE', 'SALES', doc.taxableAmount],
    ['RECEIVABLE', 'OUTPUT_GST', doc.gstAmount],
    ['RECEIVABLE', 'ROUNDING', doc.roundOff],
    ...received.map(line => [line.method, 'RECEIVABLE', line.amount])
], { customer_id: customerId }, doc.invoiceNumber);

exports.collect = async (trx, context, id, requestId, payments) => {
    const row = await trx('sales_invoices').where({ business_id: context.businessId,
        branch_id: context.branchId, id }).first(trx.raw('CAST(customer_id AS CHAR) AS customerId'));
    await post(trx, context, 'collection:' + id + ':' + requestId,
        payments.map(line => [line.method, 'RECEIVABLE', line.amount]), { customer_id: row.customerId });
};

exports.receive = (trx, context, row, method) => post(trx, context, 'purchase:' + row.id, [
    ['INVENTORY', 'PAYABLE', row.taxableAmount],
    ['INPUT_GST', 'PAYABLE', row.gstAmount],
    ['FREIGHT', 'PAYABLE', row.additionalCharges],
    ['ROUNDING', 'PAYABLE', row.roundOff],
    ['PAYABLE', method, row.paidAmount]
], { supplier_id: row.supplierId }, row.invoiceNumber);

exports.pay = (trx, context, row, method, delta) => post(trx, context,
    'supplier-payment:' + row.id + ':' + row.version, [['PAYABLE', method, delta]],
    { supplier_id: row.supplierId }, row.invoiceNumber);

exports.refund = async (trx, context, sale, row, method) => {
    const party = await sourceParty(trx, context, sale, row.sourceId);
    await post(trx, context, 'refund:' + row.id, [sale
        ? ['CUSTOMER_REFUND_DUE', method, row.refundAmount]
        : [method, 'SUPPLIER_REFUND_DUE', row.refundAmount]], party);
};

async function sourceParty(trx, context, sale, id) {
    const key = sale ? 'customer_id' : 'supplier_id';
    return trx(sale ? 'sales_invoices' : 'purchases').where({ id,
        business_id: context.businessId, branch_id: context.branchId }).first(trx.raw('CAST(?? AS CHAR) AS ??', [key, key]));
}

exports.approveReturn = async (trx, context, sale, row, result, history, source) => {
    const party = await sourceParty(trx, context, sale, row.sourceId);
    const amount = scaled(result.amount);
    const base = result.items.reduce((n, line) => n + scaled(line.taxableAmount), 0n);
    const tax = result.items.reduce((n, line) => n + scaled(line.gstAmount), 0n);
    const account = sale ? 'RECEIVABLE' : 'PAYABLE';
    const lines = [
        [sale ? 'SALES_RETURNS' : 'INVENTORY', account, base],
        [sale ? 'OUTPUT_GST' : 'INPUT_GST', account, tax],
        ['ROUNDING', account, amount - base - tax],
        [account, sale ? 'CUSTOMER_REFUND_DUE' : 'SUPPLIER_REFUND_DUE', result.refundAmount]
    ];
    await post(trx, context, 'return:' + row.id, sale ? lines : lines.map(([d,c,n]) => [c,d,n]), party);
    if (sale) {
        const costs = await trx('sale_costs').where({ business_id: context.businessId, invoice_id: row.sourceId });
        const reversals = [];
        const unknown = [];
        for (const item of result.items) {
            const cost = costs.find(c => c.line_no === item.line)?.cost;
            if (cost == null) {
                unknown.push(item.productId);
                continue;
            }
            const original = scaled(source.lines[item.line - 1].quantity, 6);
            const before = history.filter(i => i.line === item.line).reduce((n, i) => n + scaled(i.quantity, 6), 0n);
            const after = before + scaled(item.quantity, 6);
            const reversal = round(scaled(cost) * after, original) - round(scaled(cost) * before, original);
            reversals.push([item.damaged ? 'DAMAGE' : 'INVENTORY', 'COST_OF_SALES', reversal]);
        }
        await post(trx, context, 'return-cost:' + row.id, reversals);
        await missing(trx, context, 'return:' + row.id, unknown);
    }
};

exports.saleCost = async (trx, context, id, document, products) => {
    const costs = document.items.map(item => {
        const price = products.get(item.productId).purchase_price;
        const cost = price == null ? null : fixed(round(scaled(price) * scaled(item.quantity, 6), 1000000n));
        return { business_id: context.businessId, invoice_id: id, line_no: item.serialNumber,
            product_id: item.productId, unit_cost: price, cost };
    });
    await trx('sale_costs').insert(costs);
    await missing(trx, context, 'sale:' + id, costs.filter(c => c.cost === null).map(c => c.product_id));
    await post(trx, context, 'cost:' + id, costs.filter(c => c.cost !== null)
        .map(c => ['COST_OF_SALES', 'INVENTORY', c.cost]));
};
