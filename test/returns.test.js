const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/returns/return.validation');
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
        if (!res.headers.get('content-type').includes('application/json')) return { http: res.status, body: Buffer.from(await res.arrayBuffer()) };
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
    const features = await trx('features').whereIn('code', ['SALES_RETURNS', 'PURCHASE_RETURNS', 'CREDIT_SALES', 'HOLD_BILLING', 'SPLIT_PAYMENT', 'INVENTORY', 'MULTI_BRANCH', 'PURCHASE', 'NON_GST_BILLING', 'GST_BILLING', 'ACCOUNTS', 'BILLING', 'PRODUCT_MASTER', 'CUSTOMERS']);
    for (const feature of features) {
        await add('business_features', { business_id, feature_id: feature.id, is_enabled: true });
    }
    await createDefaults(trx, business_id);
    const permissions = await trx('permissions').whereIn('module', ['sales_returns', 'purchase_returns', 'branches', 'inventory', 'products', 'purchases', 'accounts', 'billing', 'business', 'customers']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['sales_returns.view', 'sales_returns.create', 'billing.view', 'billing.create', 'billing.discount_limited', 'billing.hold', 'billing.resume', 'products.view', 'customers.view'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, branch_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('returns settle credit first, reverse stock once, preserve invoices and isolate tenants', {
    skip: process.env.BGPRO_RETURN_TEST !== '1'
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
        name: 'Panel', selling_price: 100, unit_id: unit.id, category_id: category.id });
    const stock = async () => (await owner('inventory/stock')).data.items[0].quantity;
    await owner('inventory/opening', 'POST', { requestId: 'opening', productId, quantity: 25 });
    const cart = { customerId, invoiceDate: '2026-12-20', taxMode: 'NON_GST',
        details: { placeOfSupply: 'Tamil Nadu', supplyStateCode: '33' }, items: [{ productId, quantity: 1 }] };
    const invoices = 'billing/invoices';
    await db('customers').where({ business_id, id: customerId }).update({ credit_limit: 300 });
    const sale = await owner(invoices, 'POST', { ...cart, items: [{ productId, quantity: 4 }],
        requestId: 'sale', payments: [{ method: 'CASH', amount: 250 }, { method: 'CREDIT', amount: 150 }] });
    const original = invoices + '/' + sale.data.id;
    const sr = 'sales-returns';
    const pr = 'purchase-returns';
    const request = (sourceId, requestId, quantity, damaged) => ({
        sourceId, requestId, reason: 'Customer requested', items: [{ line: 1, quantity, damaged }]
    });
    const first = request(sale.data.id, 'first', 2, false);
    assert.equal((await staff(original + '/print')).http, 403);
    assert.equal((await other(original + '/pdf')).http, 404);
    assert.equal((await owner(original + '/pdf?format=A3')).http, 400);
    const copy = await owner(original + '/print?format=58MM');
    assert.ok(copy.body.toString().includes('400.00'));
    if (process.env.BGPRO_PDF_TEST === '1') {
        const pdf = await owner(original + '/pdf?format=A5');
        assert.equal(pdf.http, 200);
        assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    }
    assert.equal((await other(sr, 'POST', first)).http, 409);
    assert.equal((await owner(sr, 'POST', request(sale.data.id, 'fraction', '0.3'))).http, 400);
    const pending = await staff(sr, 'POST', first);
    assert.equal(pending.http, 201, JSON.stringify(pending.error));
    assert.equal(pending.data.status, 'PENDING');
    assert.equal((await staff(sr, 'POST', first)).data.id, pending.data.id);
    assert.equal((await owner(sr, 'POST', { ...first, reason: 'Other' })).http, 409);
    const path = sr + '/' + pending.data.id;
    assert.equal((await other(path)).http, 404);
    assert.equal((await staff(path + '/approve', 'PATCH')).http, 403);
    assert.equal(await stock(), '21.000000');
    assert.equal((await owner(original)).data.balance, '150.0000');
    const approve = url => owner(url + '/approve', 'PATCH');
    const both = await Promise.all([approve(path), approve(path)]);
    assert.equal(both[0].http, 200, JSON.stringify(both[0].error));
    assert.deepEqual(both[0].data, both[1].data);
    assert.equal(both[0].data.creditApplied, '150.0000');
    assert.equal(both[0].data.refundAmount, '50.0000');
    assert.equal(await stock(), '23.000000');
    assert.equal((await owner('billing/customers/' + customerId + '/balance')).data.outstanding, '0.0000');
    assert.equal((await owner(original)).data.total, '400.0000');
    assert.equal((await owner(original + '/payments', 'POST', { requestId: 'extra',
        payments: [{ method: 'CASH', amount: 1 }] })).http, 400);
    assert.equal((await owner(path + '/cancel', 'PATCH')).http, 409);
    const refund = method => owner(path + '/refund', 'PATCH', { method });
    assert.equal((await refund('UPI')).data.refundMethod, 'UPI');
    assert.equal((await refund('UPI')).http, 200);
    assert.equal((await refund('CASH')).http, 409);
    const second = await owner(sr, 'POST', request(sale.data.id, 'second', 2, true));
    const competing = await owner(sr, 'POST', request(sale.data.id, 'third', 1, false));
    const final = await approve(sr + '/' + second.data.id);
    assert.equal(final.data.refundAmount, '200.0000');
    assert.equal(final.data.items[0].damaged, true);
    assert.equal(await stock(), '23.000000');
    assert.equal((await approve(sr + '/' + competing.data.id)).error.code, 'RETURN_LIMIT');
    assert.equal((await owner(sr + '/' + competing.data.id + '/cancel', 'PATCH')).data.status, 'CANCELLED');
    assert.equal((await owner(sr + '?status=APPROVED')).data.items.length, 2);
    assert.equal((await owner(original)).data.paymentStatus, 'RETURNED');
    assert.deepEqual((await owner(original + '/print?format=58MM')).body, copy.body);
    const [supplierId] = await db('suppliers').insert({ business_id, party_number: 1, name: 'Supplier' });
    const draft = await owner('purchases', 'POST', { supplierId, invoiceNumber: 'P1', invoiceDate: '2026-12-19',
        taxMode: 'NON_GST', paidAmount: 50, paymentMethod: 'BANK', items: [{ productId, quantity: 2, unitPrice: 100 }] });
    const purchase = 'purchases/' + draft.data.id;
    const ret = request(draft.data.id, 'supplier', 2);
    assert.equal((await owner(pr, 'POST', ret)).http, 409);
    await owner(purchase + '/receive', 'PATCH', { version: 1 });
    const req = await owner(pr, 'POST', ret);
    const vendorPath = pr + '/' + req.data.id;
    assert.equal(await stock(), '25.000000');
    await owner('inventory/damage', 'POST', { productId, requestId: 'break', reason: 'broken', quantity: 24 });
    assert.equal((await approve(vendorPath)).error.code, 'INSUFFICIENT_STOCK');
    assert.equal((await owner(vendorPath)).data.status, 'PENDING');
    assert.equal((await owner(purchase)).data.balance, '150.0000');
    await owner('inventory/adjustments', 'POST', { productId, requestId: 'repair', reason: 'count', direction: 'INCREASE', quantity: 1 });
    const posted = await approve(vendorPath);
    assert.equal(posted.data.creditApplied, '150.0000');
    assert.equal(posted.data.refundAmount, '50.0000');
    assert.equal(await stock(), '0.000000');
    assert.equal((await owner(purchase)).data.paymentStatus, 'RETURNED');
    assert.equal((await owner(purchase + '/payment', 'PATCH', { version: 3, paidAmount: 100, paymentMethod: 'BANK' })).http, 400);
    const events = await db('business_audit_logs').where({ business_id, entity: 'SALE_RETURN', entity_id: both[0].data.id })
        .orderBy('id').pluck('action');
    assert.deepEqual(events, ['RETURN_REQUESTED', 'RETURN_APPROVED', 'REFUND_RECORDED']);
    const dashboard = await require('../src/modules/reports/report.repository').dashboard(
        { businessId: business_id, branchId: a.branch_id }, {});
    assert.equal(dashboard.sales.net, '0.0000');
    assert.equal(dashboard.sales.returned, '400.0000');
    assert.equal(dashboard.purchases.net, '0.0000');
    assert.equal(dashboard.purchases.returned, '200.0000');
    await db('users').where({ business_id, is_owner: true }).update({ branch_id: branch });
    assert.equal((await owner(path)).http, 404);
    assert.equal((await owner(vendorPath)).http, 404);
});

test('all return routes require authentication', async t => {
    const api = await client(t);
    for (const path of ['sales-returns', 'purchase-returns']) {
        for (const [method, suffix] of [['GET',''], ['POST',''], ['GET','/1'], ['PATCH','/1/approve'],
            ['PATCH','/1/cancel'], ['PATCH','/1/refund']]) {
            assert.equal((await api(null, path + suffix, method)).http, 401);
        }
    }
});

test('partial return allocation reconciles charges, tax and rounding exactly', () => {
    const { calculate } = require('../src/modules/returns/return.calculate');
    const source = { total: '4106.0000', balance: '0.0000', lines: [
        { quantity: '3.000000', total: '100.1000' }, { quantity: '4.000000', total: '4006.3000' }] };
    const history = [];
    let sum = 0n;
    for (const line of [1,2,1,1,2,2,2]) {
        const r = calculate(source, [{ line, quantity: '1.000000', damaged: false }], history);
        history.push(...r.items);
        sum += BigInt(r.amount.replace('.', ''));
    }
    assert.equal(sum, 41060000n);
    assert.throws(() => calculate(source, [{ line: 2, quantity: '0.000001' }], history));
    const item = { line: 1, quantity: '1' };
    assert.throws(() => validation.create({ sourceId: 1, reason: 'Test', requestId: 'a', items: [item, item] }, true));
});

test('print layouts escape dynamic content and preserve both tax components', () => {
    const sample = require('../scripts/sample-invoices')();
    const { render } = require('../src/modules/billing/invoice.print');
    sample.billTo.name = '<script>bad()</script>';
    for (const size of ['A4','A5','58MM','80MM']) {
        const { html } = render(sample, size);
        assert.ok(!html.includes('<script>'));
        assert.ok(html.includes('&lt;script&gt;'));
        assert.ok(html.includes('4106.00') && html.includes('-0.40'));
        assert.ok(html.match(/313\.20/g).length >= 2);
    }
});
