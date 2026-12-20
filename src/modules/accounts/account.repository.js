const db = require('../../config/database');
const stock = require('../inventory/inventory.repository');
const journal = require('./account.journal');
const { scaled, fixed } = require('./account.money');

const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);
const asId = (col, name) => db.raw('CAST(?? AS CHAR) AS ??', [col, name]);
const day = db.raw('CAST(business_date AS CHAR) AS businessDate');

async function page(query, filters, order = 'id') {
    const { page, limit } = filters;
    const rows = await query.orderBy(order, 'desc').offset((page - 1) * limit).limit(limit + 1);
    return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit) };
}

function scoped(trx, context) {
    const tenant = { business_id: cast(context.businessId), branch_id: cast(context.branchId) };
    const actor = cast(context.userId);
    const table = name => trx(name).where(tenant);
    const entries = (filters = {}) => {
        const query = table('account_entries');
        if (filters.from) query.where('business_date', '>=', filters.from);
        if (filters.to) query.where('business_date', '<=', filters.to);
        if (filters.account) query.where(group => group.where('debit', filters.account).orWhere('credit', filters.account));
        return query;
    };
    const vouchers = () => table('account_vouchers').select(asId('id', 'id'), 'kind', 'method',
        'destination', 'amount', 'category', 'memo', 'status', 'created_at as createdAt',
        'posted_at as postedAt', 'voided_at as voidedAt', 'void_reason as voidReason',
        asId('created_by', 'createdBy'), asId('posted_by', 'postedBy'), asId('voided_by', 'voidedBy'));
    const closings = () => table('cash_closings').select(asId('id', 'id'), day, 'expected', 'counted',
        'difference', 'closed_at as closedAt', 'reopened_at as reopenedAt', 'reopen_reason as reopenReason',
        asId('closed_by','closedBy'), asId('reopened_by','reopenedBy'));
    const ledger = query => query.select(asId('id','id'), day, 'event_key as reference', 'debit', 'credit',
        'amount', 'memo', 'created_at as createdAt', asId('created_by','createdBy'), asId('branch_id','branchId'),
        asId('customer_id','customerId'), asId('supplier_id','supplierId'));
    return {
        trx,
        journal: filters => page(ledger(entries(filters)), filters, 'account_entries.id'),
        async party(customer, id, filters) {
            const key = customer ? 'customer_id' : 'supplier_id';
            const account = customer ? 'RECEIVABLE' : 'PAYABLE';
            const query = trx('account_entries').where({ business_id: tenant.business_id, [key]: cast(id) })
                .where(group => group.where('debit', account).orWhere('credit', account));
            const party = await trx(customer ? 'customers' : 'suppliers')
                .where({ business_id: tenant.business_id, id: cast(id) }).first('name', 'opening_balance as openingBalance');
            if (!party) return null;
            const bills = trx(customer ? 'sales_invoices' : 'purchases')
                .where({ business_id: tenant.business_id, [key]: cast(id) });
            if (!customer) bills.where('status', 'RECEIVED');
            const due = (await bills.sum('balance as due').first()).due || '0.0000';
            const amount = scaled(due) + (customer ? 1n : -1n) * scaled(party.openingBalance);
            if (filters.from) query.where('business_date', '>=', filters.from);
            if (filters.to) query.where('business_date', '<=', filters.to);
            const history = await page(ledger(query), filters, 'account_entries.id');
            return { ...party, invoiceBalance: due, outstanding: fixed(amount), ...history };
        },
        async totals(filters = {}) {
            const rows = await entries(filters).select('debit', 'credit').sum('amount as amount').groupBy('debit','credit');
            const result = {};
            for (const { debit, credit, amount } of rows) {
                result[debit] = (result[debit] || 0n) + scaled(amount);
                result[credit] = (result[credit] || 0n) - scaled(amount);
            }
            return result;
        },
        async missingCosts(filters) {
            const query = table('account_cost_gaps');
            if (filters.from) query.where('business_date', '>=', filters.from);
            if (filters.to) query.where('business_date', '<=', filters.to);
            const row = await query.first(
                trx.raw("COUNT(DISTINCT IF(event_key LIKE 'sale:%',event_key,NULL)) AS sales"),
                trx.raw("COUNT(DISTINCT IF(event_key LIKE 'return:%',event_key,NULL)) AS returnCount"),
                trx.raw('COUNT(DISTINCT event_key) AS events'));
            return { sales: Number(row.sales), returns: Number(row.returnCount), events: Number(row.events) };
        },
        gaps(filters) {
            const query = table('account_cost_gaps').select(day, 'event_key as reference', asId('product_id','productId'));
            if (filters.from) query.where('business_date', '>=', filters.from);
            if (filters.to) query.where('business_date', '<=', filters.to);
            return page(query.orderBy('business_date', 'desc').orderBy('event_key'), filters, 'product_id');
        },
        voucher: id => vouchers().where('id', cast(id)).first(),
        replay: key => vouchers().where('request_id', key).first(),
        list(filters) {
            const query = vouchers();
            if (filters.kind) query.where('kind', filters.kind);
            if (filters.status) query.where('status', filters.status);
            return page(query, filters, 'account_vouchers.id');
        },
        async add(input, pending) {
            const { requestId, ...data } = input;
            await trx('account_vouchers').insert({ ...data, ...tenant, request_id: requestId, created_by: actor,
                status: pending ? 'PENDING' : 'POSTED', posted_by: pending ? null : actor,
                posted_at: pending ? null : trx.fn.now(3) });
            return this.replay(requestId);
        },
        decide: (id, status, reason) => table('account_vouchers').where('id', cast(id)).update(status === 'POSTED'
            ? { status, posted_by: actor, posted_at: trx.fn.now(3) }
            : { status, voided_by: actor, voided_at: trx.fn.now(3), void_reason: reason }),
        started: account => entries({ account }).first('id'),
        closing: key => closings().where('request_id', key).first(),
        active: date => closings().where('active_date', date).first(),
        closeList: filters => page(closings(), filters, 'cash_closings.id'),
        async drawer() {
            const businessDate = await journal.today(trx, context);
            const rows = await entries({ account: 'CASH', to: businessDate }).select('business_date',
                trx.raw('CAST(business_date AS CHAR) AS day'), 'debit').sum('amount as amount').groupBy('business_date','debit');
            let opening = 0n, incoming = 0n, outgoing = 0n;
            for (const row of rows) {
                const value = scaled(row.amount);
                if (row.day !== businessDate) opening += row.debit === 'CASH' ? value : -value;
                else if (row.debit === 'CASH') incoming += value;
                else outgoing += value;
            }
            return { businessDate, opening: fixed(opening), incoming: fixed(incoming), outgoing: fixed(outgoing),
                expected: fixed(opening + incoming - outgoing), closing: await this.active(businessDate) || null };
        },
        async close(input, drawer) {
            await trx('cash_closings').insert({ ...tenant, request_id: input.requestId, counted: input.counted,
                expected: drawer.expected, business_date: drawer.businessDate, closed_by: actor });
            return this.closing(input.requestId);
        },
        async reopen(id, reason) {
            await table('cash_closings').where('id', cast(id)).update({ reopened_by: actor,
                reopened_at: trx.fn.now(3), reopen_reason: reason });
            return closings().where('id', cast(id)).first();
        }
    };
}

exports.read = (context, fn) => db.transaction(trx => fn(scoped(trx, context)));
exports.write = (context, fn) => stock.write(context, trx => fn(scoped(trx, context)));
