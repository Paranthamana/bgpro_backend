const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/inventory/inventory.validation');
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
    const features = await trx('features').whereIn('code', ['INVENTORY', 'MULTI_BRANCH', 'PURCHASE', 'NON_GST_BILLING', 'GST_BILLING', 'ACCOUNTS', 'BILLING', 'PRODUCT_MASTER', 'CUSTOMERS']);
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
        const grants = permissions.filter(p => code === 'OWNER' || ['purchases.view'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, branch_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('stock, receipts, invoice rollback, transfer retries, concurrency and branch isolation', {
    skip: process.env.BGPRO_INVENTORY_TEST !== '1'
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
    const [supplierId] = await db('suppliers').insert({ business_id, party_number: 1, name: 'Supplier' });
    const category = await db('categories').where({ business_id }).first();
    let sequence = 0;
    async function product(code, track = true) {
        const unit = await db('units').where({ business_id, code }).first();
        const [id] = await db('products').insert({ business_id, category_id: category.id, unit_id: unit.id,
            name: code, product_number: ++sequence, selling_price: 100, minimum_stock: 2, track_inventory: track });
        return String(id);
    }
    const pcs = await product('PCS');
    const glass = await product('SQFT');
    const frame = await product('RFT');
    const weight = await product('KG');
    const untracked = await product('SET', false);
    const list = async () => (await owner('inventory/stock')).data.items;
    const stock = async id => (await list()).find(row => row.productId === id).quantity;
    const post = (path, productId, quantity, extra = {}) => owner('inventory/' + path, 'POST',
        { productId, quantity, requestId: randomUUID(), ...extra });
    assert.equal((await staff('inventory/stock')).http, 403);
    assert.equal((await other('inventory/stock')).data.items.length, 0);
    assert.equal((await list()).length, 4);
    assert.equal(await stock(pcs), '0.000000');
    assert.equal((await owner('inventory/low-stock')).data.items.length, 4);
    assert.equal((await post('opening', pcs, '0.5')).http, 400);
    assert.equal((await post('opening', untracked, 5)).http, 400);
    assert.equal((await post('opening', pcs, 1)).http, 200);
    assert.equal((await post('opening', pcs, 1)).http, 409);
    assert.equal((await owner('products/' + pcs, 'PATCH', { trackInventory: false })).http, 409);
    assert.equal((await post('opening', glass, '8.125001')).http, 200);
    assert.equal((await post('opening', weight, '1.25')).http, 200);
    assert.equal((await post('damage', glass, '0.125', { reason: 'Broken edge' })).http, 200);
    assert.equal(await stock(glass), '8.000001');
    assert.equal((await post('adjustments', glass, '0.000001', { direction: 'DECREASE', reason: 'Count' })).http, 200);
    assert.equal(await stock(glass), '8.000000');
    assert.equal((await post('damage', glass, 9, { reason: 'Too much' })).http, 409);
    await db('branches').insert({ business_id, branch_name: 'Closed', branch_code: 'CLOSED', status: 'INACTIVE' });
    const destinations = (await owner('inventory/transfer-destinations')).data;
    assert.equal(destinations.branchId, String(a.branch_id));
    assert.deepEqual(destinations.items, [{ id: String(branch), branchName: 'Depot', branchCode: 'DEPOT' }]);
    assert.equal((await staff('inventory/transfer-destinations')).http, 403);
    const transfer = destinationBranchId => post('transfers', glass, '2.75', { destinationBranchId, requestId: 'move1' });
    assert.equal((await transfer(b.branch_id)).http, 400);
    assert.equal((await transfer(a.branch_id)).http, 400);
    const transfers = await Promise.all([transfer(branch), transfer(branch)]);
    assert.equal(transfers[0].http, 200);
    assert.deepEqual(transfers[0].data, transfers[1].data);
    assert.equal(await stock(glass), '5.250000');
    assert.equal((await owner('inventory/movements?kind=TRANSFER_OUT')).data.items[0].otherBranchName, 'Depot');
    const depot = await owner('inventory/stock?targetBranchId=' + branch + '&productId=' + glass);
    assert.equal(depot.data.items[0].quantity, '2.750000');
    assert.equal((await owner('inventory/stock?targetBranchId=' + b.branch_id)).http, 404);
    assert.equal((await post('opening', frame, 1, { requestId: 'move1' })).http, 409);
    const receiveInput = { supplierId, invoiceNumber: 'PO1', invoiceDate: '2026-12-01', taxMode: 'NON_GST',
        items: [{ productId: frame, quantity: '2.5', unitPrice: 20 },
            { productId: frame, quantity: '3.125', unitPrice: 20 }] };
    const draft = (await owner('purchases', 'POST', receiveInput)).data;
    assert.equal(await stock(frame), '0.000000');
    const receive = () => owner('purchases/' + draft.id + '/receive', 'PATCH', { version: 1 });
    assert.equal((await receive()).http, 200);
    assert.equal((await receive()).http, 409);
    assert.equal(await stock(frame), '5.625000');
    const sale = (invoiceNumber, items, preview = false) => owner('billing/invoices' + (preview ? '/preview' : ''), 'POST',
        { customerId, invoiceNumber, invoiceDate: '2026-12-01', taxMode: 'NON_GST',
            ...(!preview && { requestId: randomUUID(), payments: [{ method: 'CASH',
                amount: items.reduce((total, line) => total + line.quantity * 100, 0) }] }),
            details: { placeOfSupply: 'Tamil Nadu', supplyStateCode: '33' }, items });
    const one = { productId: pcs, quantity: 1 };
    const tooMany = [{ productId: glass, quantity: 1 }, one, one];
    assert.equal((await sale('X', tooMany, true)).http, 200);
    assert.equal((await sale('X', tooMany)).error.code, 'INSUFFICIENT_STOCK');
    assert.equal(await stock(glass), '5.250000');
    assert.equal(await stock(pcs), '1.000000');
    assert.equal((await db('sales_invoices').where({ business_id })).length, 0);
    const results = await Promise.all(['X', 'Y'].map(number => sale(number, [one])));
    assert.deepEqual(results.map(r => r.http).sort(), [201, 409]);
    assert.equal(await stock(pcs), '0.000000');
    assert.equal((await sale('Z', [{ productId: untracked, quantity: 5 }])).http, 201);
    const history = (await owner('inventory/movements?kind=SALE')).data.items;
    assert.equal(history.length, 1);
    assert.equal(history[0].quantityChange, '-1.000000');
    assert.equal((await owner('inventory/low-stock')).data.items.length, 2);
    await db('users').where({ business_id, is_owner: true }).update({ branch_id: branch });
    assert.equal(await stock(glass), '2.750000');
    assert.equal((await owner('inventory/movements')).data.items[0].kind, 'TRANSFER_IN');
    assert.equal((await owner('inventory/movements?kind=TRANSFER_IN')).data.items[0].otherBranchName, 'Main');
    assert.equal(await stock(frame), '0.000000');
    await db('business_features').where({ business_id }).update({ is_enabled: false });
    assert.equal((await owner('inventory/stock')).error.code, 'FEATURE_DISABLED');
});

test('all inventory routes require login', async t => {
    const api = await client(t);
    for (const path of ['stock', 'low-stock', 'transfer-destinations', 'movements', 'adjustments', 'damage', 'opening', 'transfers']) {
        const method = ['stock', 'low-stock', 'transfer-destinations', 'movements'].includes(path) ? 'GET' : 'POST';
        assert.equal((await api(null, 'inventory/' + path, method)).http, 401);
    }
});

test('manual entries reject unsafe quantities, spoofed fields and missing reasons', () => {
    const valid = { requestId: 'first', productId: 1, quantity: '1.000001' };
    for (const extra of [{ quantity: 0 }, { quantity: -1 }, { quantity: 1.5 }, { quantity: '1.1234567' },
        { requestId: '' }, { branchId: 3 }, { kind: 'SALE' }, { productId: '18446744073709551616' }]) {
        assert.throws(() => validation.entry({ ...valid, ...extra }, 'OPENING'), { code: 'INVALID_INVENTORY' });
    }
    assert.throws(() => validation.entry(valid, 'DAMAGE'));
    assert.throws(() => validation.entry(valid, 'TRANSFER_OUT'));
    assert.throws(() => validation.query({ limit: '101' }));
});
