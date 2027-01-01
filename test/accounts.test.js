const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/accounts/account.validation');
const { createDefaults } = require('../src/modules/products/product.repository');
const { issueToken, hashToken } = require('../src/shared/security/session-token');
const { startSession } = require('../src/modules/auth/auth.repository');

after(() => db.destroy());

async function client(t) {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(done => server.close(done)));
    return async (token, path, method = 'GET', body) => {
        const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/' + path, {
            method, headers: { 'Content-Type': 'application/json',
                ...(token && { Authorization: 'Bearer ' + token }) },
            body: JSON.stringify(body)
        });
        if (res.headers.get('content-type').startsWith('text/csv')) {
            return { csv: await res.text(), more: res.headers.get('x-has-more') };
        }
        const json = await res.json();
        assert.equal(json.success, res.ok);
        return { http: res.status, ...json };
    };
}

async function fixture(trx) {
    const add = async (table, row) => (await trx(table).insert(row))[0];
    const business_type_id = (await trx('business_types').where({ code: 'GLASS_HARDWARE' }).first()).id;
    const business_id = await add('businesses', {
        business_type_id, gst_enabled: true, gstin: '33ABCDE1234A1Z5', business_name: 'Fixture', business_code: randomUUID().slice(0, 20)
    });
    const branch_id = await add('branches', { business_id, branch_code: 'MAIN', branch_name: 'Main', is_main_branch: true });
    await add('subscriptions', { business_id, status: 'TRIAL', amount: 0, starts_at: trx.fn.now(3),
        ends_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 7 DAY') });
    const features = await trx('features').whereIn('code', ['DASHBOARD', 'REPORTS', 'SUPPLIERS', 'CREDIT_SALES', 'HOLD_BILLING', 'SPLIT_PAYMENT', 'INVENTORY', 'MULTI_BRANCH', 'PURCHASE', 'NON_GST_BILLING', 'GST_BILLING', 'ACCOUNTS', 'BILLING', 'PRODUCT_MASTER', 'CUSTOMERS']);
    for (const feature of features) {
        await add('business_features', { business_id, feature_id: feature.id, is_enabled: true });
    }
    await createDefaults(trx, business_id);
    const permissions = await trx('permissions').whereIn('module', ['audit_logs','employees','dashboard','suppliers','expenses','reports','branches', 'inventory', 'products', 'purchases', 'accounts', 'billing', 'business', 'customers']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['reports.view_own', 'billing.view', 'billing.create', 'billing.discount_limited', 'billing.hold', 'billing.resume', 'products.view', 'customers.view'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, branch_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('accounting, approvals, cash lock, sale-time costing and outstanding balances', {
    skip: process.env.BGPRO_ACCOUNT_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro35_test');
    const api = await client(t);
    const a = await db.transaction(fixture);
    const b = await db.transaction(fixture);
    const owner = (...args) => api(a.owner, ...args);
    const staff = (...args) => api(a.staff, ...args);
    const other = (...args) => api(b.owner, ...args);
    const { business_id } = a;
    const [branch] = await db('branches').insert({ business_id, branch_name: 'Depot', branch_code: 'DEPOT' });
    const [customerId] = await db('customers').insert({ business_id, party_number: 1, name: 'Customer' });
    const unit = await db('units').where({ business_id, code: 'PCS' }).first();
    const category = await db('categories').where({ business_id }).first();
    const [productId] = await db('products').insert({ business_id, product_number: 1,
        name: 'Panel', purchase_price: 60, selling_price: 100, unit_id: unit.id, category_id: category.id });
    const stock = async () => (await owner('inventory/stock')).data.items[0].quantity;
    await owner('inventory/opening', 'POST', { requestId: 'opening', productId, quantity: 25 });
    const cart = { customerId, invoiceDate: '2026-12-20', taxMode: 'NON_GST',
        details: { placeOfSupply: 'Tamil Nadu', supplyStateCode: '33' }, items: [{ productId, quantity: 1 }] };
    const invoices = 'billing/invoices';
    const account = (path, ...args) => owner('accounts/' + path, ...args);
    const vouchers = 'vouchers';
    const voucher = (kind, amount, extra = {}) => account(vouchers, 'POST', {
        requestId: randomUUID(), kind, amount, method: 'CASH', category: 'Office', memo: 'Fixture', ...extra
    });
    assert.equal((await staff('accounts/cash')).http, 403);
    assert.equal((await voucher('OPENING', 500)).http, 201);
    assert.equal((await voucher('OPENING', 1)).http, 409);
    const expense = await voucher('EXPENSE', '30.50', { requestId: 'paper' });
    assert.equal(expense.data.status, 'PENDING');
    assert.equal((await voucher('EXPENSE', '30.50', { requestId: 'paper' })).data.id, expense.data.id);
    assert.equal((await voucher('EXPENSE', 2, { requestId: 'paper' })).http, 409);
    assert.equal((await account('cash')).data.expected, '500.0000');
    assert.equal((await owner('reports/overview')).data.expenses, '0.0000');
    const path = vouchers + '/' + expense.data.id;
    assert.equal((await other('accounts/' + path + '/approve', 'PATCH')).http, 404);
    const approvals = await Promise.all([1,2].map(() => account(path + '/approve', 'PATCH')));
    assert.deepEqual(approvals.map(r => r.http), [200, 200]);
    assert.equal((await account('cash')).data.expected, '469.5000');
    assert.equal((await owner('reports/overview')).data.expenses, '30.5000');
    const transfer = await voucher('TRANSFER', 100, { destination: 'BANK' });
    assert.equal(transfer.http, 201);
    await voucher('INCOME', 20, { method: 'BANK' });
    const update = fields => owner('customers/' + customerId, 'PATCH', fields);
    assert.equal((await update({ openingBalance: 10, creditLimit: 200 })).http, 200);
    await update({ openingBalance: 15 });
    const sale = (requestId, payments) => owner(invoices, 'POST', { ...cart, requestId, payments });
    const cash = [{ method: 'CASH', amount: 100 }];
    const result = await sale('sale', [{ method: 'CASH', amount: 40 }, { method: 'CREDIT', amount: 60 }]);
    assert.equal(result.http, 201);
    assert.ok(!JSON.stringify(result.data).includes('purchase_price'));
    const ledger = 'customers/' + customerId + '/ledger';
    assert.equal((await account(ledger)).data.outstanding, '75.0000');
    const collection = { requestId: 'receipt', payments: [{ method: 'BANK', amount: 10 }] };
    const pay = () => owner(invoices + '/' + result.data.id + '/payments', 'POST', collection);
    assert.equal((await pay()).data.balance, '50.0000');
    assert.equal((await pay()).data.balance, '50.0000');
    assert.equal((await account(ledger)).data.outstanding, '65.0000');
    await db('products').where({ business_id, id: productId }).update({ purchase_price: 80 });
    const pnl = (await account('profit-loss')).data;
    assert.equal(pnl.grossProfit, '40.0000');
    assert.equal(pnl.netProfit, '29.5000');
    assert.equal((await account('balances')).data.BANK, '130.0000');
    const close = await account('cash/close', 'POST', { requestId: 'close1', counted: 409 });
    assert.equal(close.data.expected, '409.5000');
    assert.equal(close.data.difference, '-0.5000');
    assert.equal((await account('cash/close', 'POST', { requestId: 'close1', counted: 409 })).data.id, close.data.id);
    assert.equal((await sale('blocked', cash)).error.code, 'CASH_DAY_CLOSED');
    assert.equal(await stock(), '24.000000');
    assert.equal((await owner(invoices)).data.items.length, 1);
    assert.equal((await sale('online', [{ method: 'UPI', amount: 100 }])).http, 201);
    assert.equal((await account(path + '/reverse', 'PATCH', { reason: 'Correction' })).http, 409);
    const reopen = 'cash/closings/' + close.data.id + '/reopen';
    assert.equal((await account(reopen, 'PATCH', { reason: 'Late invoice' })).http, 200);
    assert.equal((await sale('blocked', cash)).http, 201);
    assert.equal((await account(path + '/reverse', 'PATCH', { reason: 'Correction' })).http, 200);
    assert.equal((await account('cash')).data.expected, '540.0000');
    assert.equal((await account('profit-loss')).data.netProfit, '100.0000');
    const [supplierId] = await db('suppliers').insert({ business_id, party_number: 1, name: 'Supplier' });
    const draft = (await owner('purchases', 'POST', { supplierId, invoiceNumber: 'Supplier1',
        invoiceDate: '2026-12-20', taxMode: 'NON_GST', paidAmount: 20, paymentMethod: 'BANK',
        items: [{ productId, quantity: 2, unitPrice: 50 }] })).data;
    const purchase = 'purchases/' + draft.id;
    const vendor = 'suppliers/' + supplierId + '/ledger';
    assert.equal((await account(vendor)).data.outstanding, '0.0000');
    await owner(purchase + '/receive', 'PATCH', { version: 1 });
    assert.equal((await account(vendor)).data.outstanding, '80.0000');
    assert.equal((await owner(purchase + '/payment', 'PATCH', { version: 2, paidAmount: 45 })).http, 400);
    assert.equal((await owner(purchase + '/payment', 'PATCH', { version: 2, paidAmount: 45, paymentMethod: 'BANK' })).http, 200);
    assert.equal((await account(vendor)).data.outstanding, '55.0000');
    assert.equal((await account('balances')).data.BANK, '85.0000');
    assert.equal((await account('journal?account=BANK')).data.items.length, 5);
    await owner('inventory/damage', 'POST', { productId, quantity: 1, reason: 'Breakage', requestId: 'damage' });
    assert.equal((await account('profit-loss')).data.netProfit, '20.0000');
    await db('products').where({ business_id, id: productId }).update({ purchase_price: null });
    await sale('unknown', cash);
    const report = (await account('profit-loss?from=' + close.data.businessDate)).data;
    assert.equal(report.netProfit, null);
    assert.equal(report.invoicesMissingCost, 1);
    assert.equal((await account('cost-gaps')).data.items[0].productId, String(productId));
    const reports = path => owner('reports/' + path);
    assert.equal((await reports('sales?group=month')).data.items[0].net, '400.0000');
    assert.equal((await reports('sales?group=year')).data.items[0].period, close.data.businessDate.slice(0, 4));
    assert.equal((await reports('sales?to=2000-01-01')).data.items.length, 0);
    assert.equal((await reports('purchases')).data.items[0].net, '100.0000');
    assert.equal((await reports('customer-outstanding')).data.items[0].outstanding, '65.0000');
    assert.equal((await reports('supplier-outstanding')).data.items[0].outstanding, '55.0000');
    assert.equal((await reports('profit-loss')).data.netProfit, null);
    assert.equal((await reports('stock')).data.items[0].quantity, await stock());
    assert.deepEqual((await reports('low-stock')).data.items, []);
    assert.equal((await reports('employees')).data.items[0].documents, 4);
    assert.equal((await reports('dashboard')).data.sales.documents, 4);
    const overview = (await reports('overview?days=7')).data;
    assert.equal(overview.sales.net, '400.0000');
    assert.equal(overview.trend.length, 7);
    assert.equal(overview.trend.at(-1).documents, 4);
    assert.equal(overview.recent.length, 4);
    assert.equal(overview.products, 1);
    assert.equal(overview.customers, 1);
    assert.equal(overview.expenses, '0.0000');
    assert.equal(overview.purchases.net, '100.0000');
    assert.equal((await reports('overview?days=30')).data.trend.length, 30);
    assert.equal((await reports('overview?days=2')).http, 400);
    assert.equal((await staff('reports/overview')).http, 403);
    assert.equal((await other('reports/overview')).data.sales.documents, 0);
    assert.deepEqual((await other('reports/sales')).data.items, []);
    const spoof = await reports('sales?branchId=999999999');
    assert.equal(spoof.error.code, 'BRANCH_ACCESS_DENIED');
    assert.equal((await staff('reports/profit-loss')).http, 403);
    assert.equal((await staff('reports/sales?format=csv')).http, 403);
    assert.deepEqual((await staff('reports/sales')).data.items, []);
    assert.equal((await staff(invoices, 'POST', { ...cart, requestId: 'staff', payments: cash })).http, 201);
    assert.equal((await staff('reports/sales')).data.items[0].documents, 1);
    assert.equal((await reports('sales')).data.items[0].documents, 5);
    const exportPage = await reports('employees?format=csv&limit=1');
    assert.equal(exportPage.more, 'true');
    assert.match(exportPage.csv, /^employeeId,employeeName,documents,gross,returned,net/);
    assert.ok(!exportPage.csv.includes('STAFF'));
    assert.match((await reports('employees?format=csv&limit=1&page=2')).csv, /STAFF/);
    const log = (query = '') => owner('audit-logs' + query);
    assert.equal((await staff('audit-logs')).http, 403);
    const approvalsLog = await log('?action=EXPENSE_APPROVED');
    assert.equal(approvalsLog.data.items.length, 1);
    assert.equal(approvalsLog.data.items[0].entityId, expense.data.id);
    assert.equal((await log('?action=SALE_CREATED')).data.items.length, 5);
    assert.equal((await log('?action=SALE_COLLECTION')).data.items.length, 1);
    assert.equal((await log('?action=CASH_CLOSED')).data.items.length, 1);
    assert.equal((await log('?action=STOCK_DAMAGE')).data.items.length, 1);
    assert.equal((await log('?entity=PURCHASE&entityId=' + draft.id)).data.items.length, 3);
    assert.deepEqual((await other('audit-logs?action=EXPENSE_APPROVED')).data.items, []);
    const firstPage = (await log('?limit=1')).data;
    const secondPage = (await log('?limit=1&before=' + firstPage.nextBefore)).data;
    assert.ok(BigInt(firstPage.items[0].id) > BigInt(secondPage.items[0].id));
    const download = await log('?format=csv&limit=100');
    assert.match(download.csv, /EXPENSE_APPROVED/);
    assert.doesNotMatch(download.csv, /Fixture|example.invalid|session_token|password_hash|Correction/);
    const role = await db('roles').where({ business_id, code: 'STAFF' }).first();
    const view = await db('permissions').where({ code: 'audit_logs.view' }).first();
    await db('role_permissions').insert({ business_id, role_id: role.id, permission_id: view.id });
    assert.equal((await staff('audit-logs?format=csv')).http, 403);
    assert.equal((await staff('audit-logs?action=SALE_CREATED')).data.items.length, 5);
    await db('users').where({ business_id, is_owner: false }).update({ branch_id: branch });
    assert.deepEqual((await staff('audit-logs')).data.items, []);
    await db('users').where({ business_id, is_owner: true }).update({ branch_id: branch });
    assert.equal((await log('?action=SALE_CREATED')).data.items.length, 5);
    assert.deepEqual((await reports('sales')).data.items, []);
    assert.equal((await reports('overview')).data.sales.documents, 0);
    assert.equal((await account('journal')).data.items.length, 0);
    assert.equal((await account('cash')).data.expected, '0.0000');
    await db('business_features').where({ business_id }).update({ is_enabled: false });
    assert.equal((await account('balances')).error.code, 'FEATURE_DISABLED');
});

test('accounting routes require authentication', async t => {
    const api = await client(t);
    for (const path of ['cash','balances','journal','profit-loss','customers/1/ledger','suppliers/1/ledger',
        'vouchers','cash/closings']) assert.equal((await api(null, 'accounts/' + path)).http, 401);
    assert.equal((await api(null, 'accounts/vouchers', 'POST', {})).http, 401);
});

test('reject tampered vouchers, invalid dates and invalid amounts', () => {
    const row = { kind: 'TRANSFER', method: 'CASH', destination: 'BANK', requestId: 'x', amount: 10, category: 'X', memo: 'Y' };
    for (const patch of [{ amount: 1.1 }, { amount: 0 }, { amount: '-9' }, { destination: 'CASH' },
        { status: 'POSTED' }, { branchId: '1' }, { method: 'CREDIT' }, { requestId: '' }]) {
        assert.throws(() => validation.voucher({ ...row, ...patch }), { code: 'INVALID_ACCOUNT_INPUT' });
    }
    assert.throws(() => validation.query({ from: '2026-02-29' }));
    assert.throws(() => validation.close({ counted: 0, requestId: '1', expected: 10 }));
});
