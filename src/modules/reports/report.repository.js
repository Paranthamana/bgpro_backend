const db = require('../../config/database');
const AppError = require('../../shared/errors/app.error');

const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);
const periods = { day: '%Y-%m-%d', month: '%Y-%m', year: '%Y' };

function entries(trx, context, filters) {
    const query = trx('account_entries as e').where({
        'e.business_id': cast(context.businessId), 'e.branch_id': cast(context.branchId)
    });
    if (filters.from) query.where('e.business_date', '>=', filters.from);
    if (filters.to) query.where('e.business_date', '<=', filters.to);
    return query;
}

function page(query, filters) {
    return query.limit(filters.limit + 1).offset((filters.page - 1) * filters.limit);
}

// A posting can have multiple journal lines. Read its date once and attribute
// approved returns to the original salesperson, even when a manager approved them.
function trade(trx, context, filters, sale, own) {
    const table = sale ? 'sales_invoices' : 'purchases';
    const key = sale ? 'invoice_id' : 'purchase_id';
    const prefix = sale ? 'sale:' : 'purchase:';
    function source(returned) {
        const query = entries(trx, context, filters).where('e.line_no', 1);
        if (returned) {
            query.join('goods_returns as r', function () {
                this.on('r.business_id', 'e.business_id').andOn('r.branch_id', 'e.branch_id')
                    .andOn(trx.raw("e.event_key = CONCAT('return:', r.id)"));
            }).where('r.status', 'APPROVED');
        }
        query.join(table + ' as d', function () {
            this.on('d.business_id', 'e.business_id').andOn('d.branch_id', 'e.branch_id');
            if (returned) this.andOn('d.id', 'r.' + key);
            else this.andOn(trx.raw('e.event_key = CONCAT(?, d.id)', [prefix]));
        });
        if (!sale) query.where('d.status', 'RECEIVED');
        if (own) query.where('d.created_by', cast(context.userId));
        return query.select('e.business_date', 'd.business_id', 'd.created_by',
            trx.raw(returned ? '0 AS documents, 0 AS gross, r.amount AS returned'
                : '1 AS documents, d.total AS gross, 0 AS returned'));
    }
    const events = trx.unionAll([source(false), source(true)]).as('t');
    return trx.from(events).select(trx.raw('CAST(SUM(documents) AS UNSIGNED) AS documents'),
        trx.raw('SUM(gross) AS gross, SUM(returned) AS returned, SUM(gross - returned) AS net'));
}

exports.activity = (context, filters, type, own) => {
    const query = trade(db, context, filters, type !== 'purchases', own);
    if (type === 'employees') {
        query.join('users as u', function () {
            this.on('u.business_id', 't.business_id').andOn('u.id', 't.created_by');
        }).select(db.raw('CAST(u.id AS CHAR) AS employeeId'), 'u.full_name as employeeName')
            .groupBy('u.id', 'u.full_name').orderBy('u.id');
    } else {
        query.select(db.raw('DATE_FORMAT(t.business_date, ?) AS period', [periods[filters.group]]))
            .groupBy('period').orderBy('period', 'desc');
    }
    return page(query, filters);
};

exports.dashboard = (context, filters) => db.transaction(async trx => {
    const summary = async sale => {
        const row = await trade(trx, context, filters, sale, false).first();
        return row.documents == null ? { documents: 0, gross: '0.0000', returned: '0.0000', net: '0.0000' } : row;
    };
    return { sales: await summary(true), purchases: await summary(false) };
});

// Read all tiles and lists in the same branch snapshot as the journal.
exports.overview = (context, days) => db.transaction(async trx => {
    const to = await require('../accounts/account.journal').today(trx, context);
    const offset = n => new Date(Date.parse(to) - n * 86400000).toISOString().slice(0, 10);
    const from = offset(days - 1);
    const filters = { from, to };
    const allowed = (feature, ...grants) => context.features.includes(feature)
        && grants.every(grant => context.permissions.includes(grant));
    const business_id = cast(context.businessId);
    const branch_id = cast(context.branchId);
    const profile = await trx('businesses as b')
        .join('branches as r', 'r.business_id', 'b.id').join('users as u', 'u.business_id', 'b.id')
        .where({ 'b.id': business_id, 'r.id': branch_id, 'r.status': 'ACTIVE', 'u.id': cast(context.userId) })
        .first('b.business_name as businessName', 'r.branch_name as branchName', 'u.full_name as userName', 'b.timezone',
            'b.gst_enabled as gstEnabled', trx.raw('COALESCE(r.gstin, b.gstin) AS gstin'));
    if (!profile) throw new AppError('BRANCH_ACCESS_DENIED');
    profile.gstEnabled = Boolean(profile.gstEnabled);
    if (!profile.gstEnabled) profile.gstin = null;
    if (context.isOwner && allowed('MULTI_BRANCH', 'branches.view')) {
        profile.canCreateBranch = allowed('BRANCH_CREATION', 'branches.create');
        profile.branches = await trx('branches').where({ business_id, status: 'ACTIVE' })
            .select(trx.raw('CAST(id AS CHAR) AS id'), 'branch_name as name', 'branch_code as code')
            .orderBy('is_main_branch', 'desc').orderBy('branch_code');
    }
    const count = async table => Number((await trx(table).where({ business_id, is_active: 1 }).count('* as n').first()).n);
    const summary = async sale => {
        const row = await trade(trx, context, filters, sale, false).first();
        return row.documents == null ? { documents: 0, gross: '0.0000', returned: '0.0000', net: '0.0000' } : row;
    };
    const length = Math.max(7, days);
    const rows = await trade(trx, context, { from: offset(length - 1), to }, true, false)
        .select(trx.raw('CAST(t.business_date AS CHAR) AS day')).groupBy('t.business_date');
    const byDay = new Map(rows.map(row => [row.day, row]));
    const trend = Array.from({ length }, (_, i) => {
        const day = offset(length - 1 - i);
        return byDay.get(day) || { day, documents: 0, gross: '0.0000', returned: '0.0000', net: '0.0000' };
    });
    const invoices = entries(trx, context, filters).join('sales_invoices as s', function () {
        this.on('s.business_id', 'e.business_id').andOn('s.branch_id', 'e.branch_id')
            .andOn(trx.raw("e.event_key = CONCAT('sale:', s.id)"));
    }).where('e.line_no', 1).select(trx.raw('CAST(s.id AS CHAR) AS id, CAST(e.business_date AS CHAR) AS day'),
        's.invoice_number as number', 's.total', 's.returned_amount as returned', 's.payment_status as status',
        's.balance').orderBy('e.id', 'desc').limit(6);
    if (allowed('CUSTOMERS', 'customers.view')) invoices.select(trx.raw("s.document->>'$.billTo.name' AS customer"));
    const data = { ...profile, branchId: context.branchId, from, to, days, sales: await summary(true),
        trend, recent: await invoices };
    if (allowed('PRODUCT_MASTER', 'products.view')) data.products = await count('products');
    if (allowed('CUSTOMERS', 'customers.view')) data.customers = await count('customers');
    if (allowed('PURCHASE', 'purchases.view', 'products.view_purchase_price')) data.purchases = await summary(false);
    if (allowed('ACCOUNTS', 'accounts.view', 'expenses.view')) {
        const row = await entries(trx, context, filters).first(change(trx, 'EXPENSES', 1, 'expenses'));
        data.expenses = row.expenses || '0.0000';
    }
    return data;
});

function change(trx, account, sign, alias) {
    const [plus, minus] = sign === 1 ? ['e.debit', 'e.credit'] : ['e.credit', 'e.debit'];
    return trx.raw('SUM(CASE WHEN ?? = ? THEN e.amount WHEN ?? = ? THEN -e.amount ELSE 0 END) AS ??',
        [plus, account, minus, account, alias]);
}

exports.gst = (context, filters) => {
    const accounts = ['OUTPUT_GST', 'INPUT_GST'];
    const query = entries(db, context, filters)
        .where(q => q.whereIn('e.debit', accounts).orWhereIn('e.credit', accounts))
        .select(db.raw('DATE_FORMAT(e.business_date, ?) AS period', [periods[filters.group]]),
            change(db, 'OUTPUT_GST', -1, 'outputGst'), change(db, 'INPUT_GST', 1, 'inputGst'))
        .groupBy('period').orderBy('period', 'desc');
    return page(query, filters);
};

exports.outstanding = (context, filters, customer) => {
    const key = customer ? 'customer_id' : 'supplier_id';
    const account = customer ? 'RECEIVABLE' : 'PAYABLE';
    const query = entries(db, context, filters)
        .join((customer ? 'customers' : 'suppliers') + ' as p', function () {
            this.on('p.business_id', 'e.business_id').andOn('p.id', 'e.' + key);
        }).where(q => q.where('e.debit', account).orWhere('e.credit', account))
        .select(db.raw('CAST(p.id AS CHAR) AS partyId'), 'p.name',
            change(db, account, customer ? 1 : -1, 'outstanding'))
        .groupBy('p.id', 'p.name').having('outstanding', '<>', 0).orderBy('p.id');
    return page(query, filters);
};
