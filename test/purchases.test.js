const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/purchase/purchase.validation');
const { calculate } = require('../src/modules/purchase/purchase.calculate');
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
        business_type_id, business_name: 'Fixture', business_code: randomUUID().slice(0, 20)
    });
    const branch_id = await add('branches', { business_id, branch_code: 'MAIN', branch_name: 'Main', is_main_branch: true });
    await add('subscriptions', { business_id, status: 'TRIAL', amount: 0, starts_at: trx.fn.now(3),
        ends_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 7 DAY') });
    const features = await trx('features').whereIn('code', ['INVENTORY', 'PURCHASE', 'NON_GST_BILLING', 'GST_BILLING', 'ACCOUNTS']);
    for (const feature of features) {
        await add('business_features', { business_id, feature_id: feature.id, is_enabled: true });
    }
    await createDefaults(trx, business_id);
    const permissions = await trx('permissions').whereIn('module', ['products', 'purchases', 'accounts']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['purchases.view'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('MySQL purchase lifecycle, locks, financial controls and tenant boundaries', {
    skip: process.env.BGPRO_PURCHASE_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro35_test');
    const api = await client(t);
    const a = await db.transaction(fixture);
    const b = await db.transaction(fixture);
    const owner = (...args) => api(a.owner, ...args);
    const staff = (...args) => api(a.staff, ...args);
    const other = (...args) => api(b.owner, ...args);
    async function addProduct(code, product_number) {
        const business_id = a.business_id;
        const unit = await db('units').where({ business_id, code }).first();
        const category = await db('categories').where({ business_id, name: code === 'SQFT' ? 'Glass' : 'Aluminium' }).first();
        const [id] = await db('products').insert({ business_id, product_number, name: 'Sample',
            category_id: category.id, unit_id: unit.id, purchase_price: '31.1234', selling_price: '65.2500' });
        return String(id);
    }
    const sheet = await addProduct('SQFT', 1);
    const piece = await addProduct('PCS', 2);
    const [supplierId] = await db('suppliers').insert({ business_id: a.business_id, party_number: 1,
        name: 'Fixture supplier', credit_limit: '200.0000', opening_balance: '-10.0000' });
    const [foreign] = await db('suppliers').insert({ business_id: b.business_id, party_number: 1, name: 'Other' });
    const input = { ...draft, supplierId, items: [{ ...draft.items[0], productId: sheet },
        { productId: piece, quantity: 2, unitPrice: '10.00', gstPercent: 5 }] };
    const create = body => owner('purchases', 'POST', body);
    assert.equal((await staff('purchases')).http, 403);
    assert.equal((await create({ ...input, supplierId: foreign })).http, 400);
    assert.equal((await create({ ...input, items: [{ ...input.items[0], productId: piece }] })).http, 400);
    assert.equal((await create({ ...input, items: [{ ...input.items[0], productId: '99999999' }] })).http, 400);
    const first = await create(input);
    assert.equal(first.http, 201, JSON.stringify(first.error));
    const row = first.data;
    assert.equal(row.status, 'DRAFT');
    assert.equal(row.invoiceDate, input.invoiceDate);
    assert.equal(row.items.length, 2);
    assert.equal(row.items[0].unitCode, 'SQFT');
    assert.equal(row.total, '144.0000');
    assert.equal(row.paymentStatus, 'UNPAID');
    assert.equal((await create(input)).http, 409);
    const path = 'purchases/' + row.id;
    assert.equal((await other(path)).http, 404);
    assert.equal((await other(path + '/receive', 'PATCH', { version: 1 })).http, 404);
    assert.equal((await owner(path + '/payment', 'PATCH', { version: 1, paidAmount: 5, paymentMethod: 'BANK' })).http, 409);
    const edit = body => owner(path, 'PUT', { ...input, version: 1, ...body });
    assert.equal((await edit({ supplierId: foreign })).http, 400);
    assert.equal((await owner(path)).data.version, 1);
    assert.equal((await edit({ paidAmount: 20 })).http, 400);
    assert.equal((await edit({ paidAmount: 20, paymentMethod: 'CASH' })).data.balance, '124.0000');
    assert.equal((await edit({})).http, 409);
    const receive = (url, version) => owner(url + '/receive', 'PATCH', { version });
    await db('products').where({ id: sheet }).update({ is_active: false });
    assert.equal((await receive(path, 2)).http, 400);
    await db('products').where({ id: sheet }).update({ is_active: true });
    const results = await Promise.all([receive(path, 2), receive(path, 2)]);
    assert.deepEqual(results.map(r => r.http).sort(), [200, 409]);
    assert.equal((await owner(path)).data.status, 'RECEIVED');
    assert.equal((await owner(path + '/cancel', 'PATCH', { version: 3 })).http, 409);
    assert.equal((await owner(path, 'PUT', { ...input, version: 3 })).http, 409);
    const second = await create({ ...input, invoiceNumber: 'B', taxMode: 'INCLUSIVE' });
    const next = 'purchases/' + second.data.id;
    assert.equal(second.data.total, '125.0000');
    assert.equal((await receive(next, 1)).error.code, 'PURCHASE_CREDIT_LIMIT');
    const pay = paidAmount => owner(path + '/payment', 'PATCH', { version: 3, paidAmount, paymentMethod: 'BANK' });
    assert.equal((await pay(145)).http, 400);
    assert.equal((await pay(19)).http, 400);
    assert.equal((await pay(144)).data.paymentStatus, 'PAID');
    assert.equal((await pay(144)).http, 409);
    assert.equal((await receive(next, 1)).http, 200);
    const history = await owner('purchases?status=RECEIVED&paymentStatus=PAID&from=2026-04-01&supplierId=' + supplierId);
    assert.equal(history.data.items.length, 1);
    assert.equal(history.data.items[0].id, row.id);
    const nonGst = { ...input, invoiceNumber: 'C', taxMode: 'NON_GST',
        items: [{ productId: piece, quantity: 2, unitPrice: 15 }] };
    const third = await create(nonGst);
    assert.equal(third.data.gstAmount, '0.0000');
    const cancel = 'purchases/' + third.data.id + '/cancel';
    assert.equal((await owner(cancel, 'PATCH', { version: 1 })).data.status, 'CANCELLED');
    assert.equal((await create(nonGst)).http, 201);
    assert.equal((await owner('purchases?limit=1')).data.hasMore, true);
    // IDs are strings in responses. SQL must order by the original numeric columns.
    const many = await create({ ...nonGst, invoiceNumber: 'MANY',
        items: Array.from({ length: 12 }, (_, i) => ({ productId: piece, quantity: i + 1, unitPrice: 1 })) });
    assert.deepEqual(many.data.items.map(item => Number(item.quantity)), Array.from({ length: 12 }, (_, i) => i + 1));
    assert.equal((await owner('purchases?limit=1')).data.items[0].id, many.data.id);
    const [branch_id] = await db('branches').insert({ business_id: a.business_id, branch_code: 'SECOND', branch_name: 'Second' });
    await db('users').where({ business_id: a.business_id, is_owner: true }).update({ branch_id });
    assert.equal((await owner(path)).http, 404);
    assert.equal((await owner('purchases')).data.items.length, 0);
    await db('business_features').where({ business_id: a.business_id }).update({ is_enabled: false });
    assert.equal((await owner('purchases')).error.code, 'FEATURE_DISABLED');
    await db('subscriptions').where({ business_id: b.business_id }).update({ status: 'EXPIRED' });
    assert.equal((await other('purchases')).error.code, 'SUBSCRIPTION_EXPIRED');
});

const draft = { supplierId: '1', invoiceNumber: 'A', invoiceDate: '2026-12-20', taxMode: 'EXCLUSIVE',
    additionalCharges: 5, items: [{ productId: '1', quantity: '1.25', unitPrice: 88, discount: 10, gstPercent: 18 }] };

test('purchase routes require authentication', async t => {
    const api = await client(t);
    for (const [method, path] of [['GET', ''], ['GET', '/1'], ['POST', ''], ['PUT', '/1'],
        ['PATCH', '/1/receive'], ['PATCH', '/1/cancel'], ['PATCH', '/1/payment']]) {
        assert.equal((await api(null, 'purchases' + path, method)).http, 401);
    }
});

test('exact purchase amounts, inclusive and exclusive tax, discounts and charges', () => {
    const price = data => calculate(validation.draft({ ...draft, ...data })).header;
    assert.equal(price({}).total, '123.0000');
    const inclusive = price({ taxMode: 'INCLUSIVE' });
    assert.equal(inclusive.gst_amount, '15.2542');
    assert.equal(inclusive.taxable_amount, '84.7458');
    assert.equal(inclusive.total, '105.0000');
    assert.equal(price({ items: [{ productId: 1, quantity: '0.5', unitPrice: '0.0001', gstPercent: 0 }] }).total, '5.0001');
    assert.equal(price({ additionalCharges: 0, items: [{ productId: 1, quantity: 1,
        unitPrice: '999999999999999.9999', gstPercent: 0 }] }).total, '999999999999999.9999');
});

test('purchase validation rejects forged totals, impossible dates, invalid rates, overflow and overpayment', () => {
    for (const data of [{ total: 1 }, { branchId: 2 }, { supplierId: '0' }, { invoiceDate: '2026-02-29' },
        { items: [] }, { paidAmount: '123.0001' }, { taxMode: 'NON_GST' }, { invoiceNumber: ' ' },
        ...[{ quantity: 0 }, { quantity: 1.2 }, { quantity: '1.1234567' }, { gstPercent: '100.0001' },
            { discount: 111 }, { unitPrice: '-1' }, { unitPrice: '999999999999999.9999' }]
            .map(line => ({ items: [{ ...draft.items[0], ...line }] }))]) {
        assert.throws(() => calculate(validation.draft({ ...draft, ...data })), { code: 'INVALID_PURCHASE' });
    }
    assert.throws(() => validation.query({ from: '2026-02-02', to: '2026-01-01' }));
    assert.throws(() => validation.action({ version: 0 }));
});
