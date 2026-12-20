const db = require('../../config/database');
const stock = require('../inventory/inventory.repository');
const AppError = require('../../shared/errors/app.error');
const cast = value => db.raw('CAST(? AS UNSIGNED)', [value]);
const idColumn = db.raw('CAST(id AS CHAR) AS id');
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const paginate = (query, { page, limit }) => query.offset((page - 1) * limit).limit(limit + 1);

function scoped(trx, context) {
    const business_id = cast(context.businessId);
    const branch_id = cast(context.branchId);
    const created_by = cast(context.userId);
    const invoices = () => trx('sales_invoices').where({ business_id, branch_id });
    const holds = () => trx('held_bills').where({ business_id, branch_id });
    const paymentRows = id => trx('sales_payments').where({ business_id, invoice_id: cast(id) });
    const holdFields = [idColumn, 'status', 'cart', 'created_at as createdAt', trx.raw('CAST(invoice_id AS CHAR) AS invoiceId')];
    const summary = () => invoices().select(idColumn, 'invoice_number as invoiceNumber',
        trx.raw('CAST(invoice_date AS CHAR) AS invoiceDate'), trx.raw('CAST(customer_id AS CHAR) AS customerId'),
        trx.raw("document->>'$.billTo.name' AS customerName"), 'total', 'paid_amount as paidAmount',
        'returned_amount as returnedAmount', 'credit_applied as creditApplied', 'balance', 'payment_status as paymentStatus', trx.raw('CAST(due_date AS CHAR) AS dueDate'));
    return {
        trx,
        async number(date) {
            const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
            const prefix = 'INV/' + String(year).slice(-2) + String(year + 1).slice(-2) + '/';
            // Continue existing numeric books when transitioning to the prefixed format.
            const result = await trx('sales_invoices').where({ business_id, financial_year: year })
                .whereRaw('invoice_number REGEXP ?', ['^(' + prefix + '[0-9]{6}|[0-9]{1,6})$'])
                .first(trx.raw('MAX(CAST(RIGHT(invoice_number, 6) AS UNSIGNED)) AS last'));
            const next = Number(result.last || 0) + 1;
            if (next > 999999) throw new AppError('INVOICE_SEQUENCE_FULL');
            return prefix + String(next).padStart(6, '0');
        },
        async replay(key) {
            const row = await invoices().where('checkout_key', key).first(idColumn, 'checkout_payload as payload');
            if (row) row.payload = parse(row.payload);
            return row;
        },
        async get(id) {
            const row = await summary().where('id', cast(id)).first('document');
            if (!row) throw new AppError('INVOICE_NOT_FOUND');
            const { document, ...fields } = row;
            const payments = await paymentRows(id).select('kind', 'method', 'amount', 'created_at as createdAt')
                .orderBy('id');
            return { ...parse(document), ...fields, payments };
        },
        list(filters) {
            const query = summary();
            const { customerId, paymentStatus, from, to, q } = filters;
            if (customerId) query.where('customer_id', cast(customerId));
            if (paymentStatus) query.where('payment_status', paymentStatus);
            if (from) query.where('invoice_date', '>=', from);
            if (to) query.where('invoice_date', '<=', to);
            if (q) query.where(group => group.whereRaw('LOCATE(?, invoice_number) > 0', [q])
                .orWhereRaw("LOCATE(?, document->>'$.billTo.name') > 0", [q]));
            return paginate(query.orderBy('invoice_date', 'desc').orderBy('sales_invoices.id', 'desc'), filters);
        },
        async customer(id, lock = false) {
            const query = trx('customers').where({ business_id, id: cast(id) });
            if (lock) query.forUpdate();
            const customer = await query.first('opening_balance', 'credit_limit', 'credit_days', 'is_active');
            if (!customer || (lock && !customer.is_active)) throw new AppError('INVALID_INVOICE_REFERENCE');
            const result = await trx('sales_invoices').where({ business_id, customer_id: cast(id) })
                .whereIn('payment_status', ['UNPAID', 'PARTIAL']).sum('balance as outstanding').first();
            return { ...customer, outstanding: result.outstanding || '0.0000' };
        },
        payments(id, key, kind, lines) {
            if (!lines.length) return;
            return trx('sales_payments').insert(lines.map(({ method, amount }) => ({
                business_id, invoice_id: cast(id), created_by, kind, request_id: key, method, amount
            })));
        },
        collection: (id, key) => paymentRows(id).where({ kind: 'COLLECTION', request_id: key })
            .orderBy('id').select('method', 'amount'),
        updatePaid: (id, paid) => invoices().where('id', cast(id)).update({ paid_amount: paid }),
        async hold(id, requestId) {
            const row = await holds().where(id ? { id: cast(id) } : { request_id: requestId }).first(...holdFields);
            if (row) row.cart = parse(row.cart);
            return row;
        },
        async heldList(filters) {
            const rows = await paginate(holds().where('status', 'HELD').select(...holdFields)
                .orderBy('held_bills.id', 'desc'), filters);
            return rows.map(row => ({ ...row, cart: parse(row.cart) }));
        },
        addHold: ({ requestId, cart }) => trx('held_bills').insert({ business_id, branch_id, created_by,
            request_id: requestId, cart: JSON.stringify(cart) }),
        finish: (id, invoiceId) => holds().where({ id: cast(id), status: 'HELD' })
            .update(invoiceId ? { status: 'COMPLETED', invoice_id: invoiceId } : { status: 'CANCELLED' })
    };
}

exports.read = (context, run) => db.transaction(trx => run(scoped(trx, context)));
exports.write = (context, run) => stock.write(context, trx => run(scoped(trx, context)));
