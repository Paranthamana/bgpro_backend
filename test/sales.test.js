const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/billing/sales.validation');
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
    const features = await trx('features').whereIn('code', ['CREDIT_SALES', 'HOLD_BILLING', 'SPLIT_PAYMENT', 'INVENTORY', 'MULTI_BRANCH', 'PURCHASE', 'NON_GST_BILLING', 'GST_BILLING', 'ACCOUNTS', 'BILLING', 'PRODUCT_MASTER', 'CUSTOMERS']);
    for (const feature of features) {
        await add('business_features', { business_id, feature_id: feature.id, is_enabled: true });
    }
    await createDefaults(trx, business_id);
    const permissions = await trx('permissions').whereIn('module', ['branches', 'inventory', 'products', 'purchases', 'accounts', 'billing', 'business', 'customers']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['billing.view', 'billing.create', 'billing.discount_limited', 'billing.hold', 'billing.resume', 'products.view', 'customers.view'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, branch_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('cash, UPI, card, split credit, discounts, holds, collections and scoped numbering', {
    skip: process.env.BGPRO_BILLING_TEST !== '1'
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
    const holds = 'billing/holds';
    const balance = 'billing/customers/' + customerId + '/balance';
    const tender = (method, amount) => ({ method, amount });
    const cash = { requestId: 'first', payments: [tender('CASH', 100)] };
    const checkout = (payload, api = owner) => api(invoices, 'POST', { ...cart, ...payload });
    const manual = await checkout({ ...cash, invoiceNumber: '50' });
    assert.equal(manual.http, 201);
    assert.equal(manual.data.paymentStatus, 'PAID');
    assert.equal(manual.data.paidAmount, '100.0000');
    const split = { requestId: 'split', payments: [tender('UPI', '25.5000'), tender('CARD', '74.50')] };
    const concurrent = await Promise.all([checkout(split), checkout(split)]);
    assert.equal(concurrent[0].http, 201, JSON.stringify(concurrent[0].error));
    assert.equal(concurrent[1].data.id, concurrent[0].data.id);
    assert.equal(concurrent[0].data.invoiceNumber, 'INV/2627/000051');
    assert.equal(concurrent[0].data.payments.length, 2);
    assert.equal(await stock(), '23.000000');
    assert.equal((await checkout({ ...cash, requestId: 'split' })).error.code, 'BILLING_REQUEST_CONFLICT');
    const discount = { items: [{ productId, quantity: 1, discount: 10 }], requestId: 'offer',
        payments: [tender('CASH', 90)] };
    assert.equal((await checkout(discount, staff)).http, 403);
    assert.equal((await checkout(discount)).data.discount, '10.0000');
    const credit = { requestId: 'credit', payments: [tender('CASH', 20), tender('CREDIT', 80)] };
    assert.equal((await checkout(credit)).error.code, 'CUSTOMER_CREDIT_LIMIT');
    await db('customers').where({ business_id, id: customerId }).update({
        credit_limit: 100, credit_days: 15, opening_balance: 20 });
    const bill = await checkout(credit, staff);
    assert.equal(bill.data.paymentStatus, 'PARTIAL');
    assert.equal(bill.data.balance, '80.0000');
    assert.equal(bill.data.dueDate, '2027-01-04');
    assert.equal((await owner(balance)).data.outstanding, '100.0000');
    assert.equal((await staff(balance)).http, 403);
    assert.equal((await checkout({ ...credit, requestId: 'again' })).http, 409);
    const path = invoices + '/' + bill.data.id;
    assert.equal((await other(path)).http, 404);
    const collect = (payload, api = owner) => api(path + '/payments', 'POST', payload);
    const payment = { requestId: 'receipt', payments: [tender('UPI', 30)] };
    assert.equal((await collect(payment, staff)).http, 403);
    assert.equal((await collect(payment, other)).http, 404);
    assert.equal((await collect(payment)).data.balance, '50.0000');
    assert.equal((await collect(payment)).data.balance, '50.0000');
    assert.equal((await collect({ ...payment, payments: [tender('UPI', 20)] })).http, 409);
    assert.equal((await collect({ requestId: 'high', payments: [tender('CARD', 51)] })).http, 400);
    assert.equal((await collect({ requestId: 'rest', payments: [tender('CARD', 50)] })).data.paymentStatus, 'PAID');
    assert.equal((await owner(balance)).data.outstanding, '20.0000');
    assert.equal(await stock(), '21.000000');
    const hold = await staff(holds, 'POST', { ...cart, requestId: 'hold' });
    assert.equal(hold.http, 201);
    const holdPath = holds + '/' + hold.data.id;
    assert.equal((await staff(holds)).data.items.length, 1);
    assert.equal((await other(holdPath)).http, 404);
    assert.equal((await staff(holdPath)).data.preview.total, '100.0000');
    assert.equal(await stock(), '21.000000');
    const finish = key => staff(holdPath + '/checkout', 'POST', { ...cash, requestId: key });
    await db('products').where({ business_id, id: productId }).update({ selling_price: 101 });
    assert.equal((await finish('finish')).http, 400);
    assert.equal((await staff(holdPath)).data.preview.total, '101.0000');
    await db('products').where({ business_id, id: productId }).update({ selling_price: 100 });
    const results = await Promise.all([finish('finish'), finish('finish2')]);
    assert.deepEqual(results.map(r => r.http).sort(), [201,409]);
    const accepted = results[0].http === 201 ? 'finish' : 'finish2';
    assert.equal((await finish(accepted)).http, 201);
    assert.equal((await staff(holds)).data.items.length, 0);
    assert.equal(await stock(), '20.000000');
    const hold2 = await owner(holds, 'POST', { ...cart, requestId: 'cancel' });
    assert.equal((await owner(holds + '/' + hold2.data.id + '/cancel', 'PATCH')).data.status, 'CANCELLED');
    const next = await checkout({ ...cash, requestId: 'new-year', invoiceDate: '2027-04-01' });
    assert.equal(next.data.invoiceNumber, 'INV/2728/000001');
    const history = await owner(invoices + '?paymentStatus=PAID&from=2026-04-01&to=2027-03-31&q=Customer');
    assert.equal(history.data.items.length, 5);
    await db('customers').where({ business_id, id: customerId }).update({ credit_limit: 120 });
    const competing = await Promise.all(['credit1', 'credit2'].map(requestId =>
        checkout({ requestId, payments: [tender('CREDIT', 100)] })));
    assert.deepEqual(competing.map(r => r.http).sort(), [201, 409]);
    assert.equal(competing.find(r => r.http === 201).data.paymentStatus, 'UNPAID');
    assert.equal((await owner(balance)).data.outstanding, '120.0000');
    assert.equal((await owner(invoices + '?paymentStatus=UNPAID')).data.items.length, 1);
    const disable = code => db('business_features').where({ business_id })
        .whereIn('feature_id', db('features').where({ code }).select('id')).update({ is_enabled: false });
    await disable('HOLD_BILLING');
    assert.equal((await owner(holds)).http, 403);
    await disable('CREDIT_SALES');
    assert.equal((await checkout({ requestId: 'blocked', payments: [tender('CREDIT', 100)] })).http, 403);
    await disable('SPLIT_PAYMENT');
    assert.equal((await checkout({ ...split, requestId: 'blocked2' })).http, 403);
    await db('users').where({ business_id, is_owner: true }).update({ branch_id: branch });
    assert.equal((await owner(path)).http, 404);
    assert.equal((await owner(invoices)).data.items.length, 0);
});

test('billing operations require login', async t => {
    const api = await client(t);
    for (const [method, suffix] of [['GET','invoices'], ['GET','customers/1/balance'],
        ['POST','invoices/1/payments'], ['POST','holds'], ['GET','holds'], ['GET','holds/1'],
        ['POST','holds/1/checkout'], ['PATCH','holds/1/cancel']]) {
        assert.equal((await api(null, 'billing/' + suffix, method)).http, 401);
    }
});

test('invalid and duplicate payment methods, card data and forged balances are rejected', () => {
    const cash = { method: 'CASH', amount: 1 };
    for (const payments of [[], [cash, cash], [{ ...cash, amount: 0 }], [{ ...cash, amount: '1.00001' }],
        [{ ...cash, method: 'OTHER' }], [{ ...cash, method: 'CARD', cardNumber: 'invalid' }],
        [{ ...cash, method: 'CREDIT' }]]) {
        assert.throws(() => validation.collection({ requestId: 'id', payments }));
    }
    assert.throws(() => validation.collection({ requestId: 'id', payments: [cash], balance: 0 }));
    assert.throws(() => validation.checkout({ requestId: 'id' }));
});
