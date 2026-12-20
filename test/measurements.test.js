const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/measurements/measurement.validation');
const calculate = require('../src/modules/measurements/measurement.calculate');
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
    const features = await trx('features').whereIn('code', ['PRODUCT_MASTER', 'MEASUREMENT_BILLING', 'GLASS_CALCULATION', 'ALUMINIUM_CALCULATION']);
    for (const feature of features) {
        await add('business_features', { business_id, feature_id: feature.id, is_enabled: true });
    }
    await createDefaults(trx, business_id);
    const permissions = await trx('permissions').whereIn('module', ['products', 'billing']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['products.view'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('MySQL preview uses active tenant rates, checks permissions and isolates features', {
    skip: process.env.BGPRO_MEASUREMENT_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro34_test');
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
    const glass = 'measurements/glass';
    const aluminium = 'measurements/aluminium';
    const sheet = { ...sheetInput, productId: await addProduct('SQFT', 1) };
    const bar = { ...barInput, productId: await addProduct('RFT', 2) };
    const quote = await owner(glass, 'POST', sheet);
    assert.equal(quote.http, 200);
    assert.equal(quote.data.chargeableQuantity, '12.000000');
    assert.equal(quote.data.amount, '783.0000');
    assert.ok(!('purchasePrice' in quote.data));
    assert.equal((await owner(aluminium, 'POST', bar)).data.amount, '391.5000');
    const frame = await owner(aluminium, 'POST', { ...sheet, productId: bar.productId });
    assert.equal(frame.data.mode, 'FRAME');
    assert.equal(frame.data.chargeableQuantity, '20.000000');
    assert.equal(frame.data.amount, '1305.0000');
    assert.equal((await owner(glass, 'POST', { ...sheet, sellingPrice: 1 })).http, 400);
    assert.equal((await owner(glass, 'POST', { ...sheet, productId: bar.productId })).http, 400);
    assert.equal((await other(glass, 'POST', sheet)).http, 404);
    assert.equal((await staff(glass, 'POST', sheet)).error.code, 'PERMISSION_DENIED');
    await db('products').where({ id: sheet.productId }).update({ is_active: false });
    assert.equal((await owner(glass, 'POST', sheet)).http, 404);
    const disable = code => db('business_features').where({ business_id: a.business_id })
        .whereIn('feature_id', db('features').select('id').where({ code })).update({ is_enabled: false });
    await disable('GLASS_CALCULATION');
    assert.equal((await owner(glass, 'POST', sheet)).error.code, 'FEATURE_DISABLED');
    assert.equal((await owner(aluminium, 'POST', bar)).http, 200);
    await disable('MEASUREMENT_BILLING');
    assert.equal((await owner(aluminium, 'POST', bar)).error.code, 'FEATURE_DISABLED');
    await db('subscriptions').where({ business_id: b.business_id }).update({ status: 'EXPIRED' });
    assert.equal((await other(glass, 'POST', sheet)).error.code, 'SUBSCRIPTION_EXPIRED');
});

const sheetInput = { productId: '1', unit: 'IN', width: 24, height: 36, pieces: 2 };
const barInput = { productId: '2', mode: 'LENGTH', unit: 'MM', length: '914.4', pieces: 2 };

function preview(kind, body, unitCode, sellingPrice = '65.2500') {
    return calculate(kind, validation(kind, body), {
        unitCode, sellingPrice, dimension: kind === 'glass' ? 'AREA' : 'LENGTH'
    });
}

test('both measurement routes require login', async t => {
    const api = await client(t);
    for (const kind of ['glass', 'aluminium']) {
        assert.equal((await api(null, 'measurements/' + kind, 'POST', {})).http, 401);
    }
});

test('glass price uses exact square feet and square metres', () => {
    assert.equal(preview('glass', sheetInput, 'SQFT').amount, '783.0000');
    assert.equal(preview('glass', { ...sheetInput, unit: 'MM', width: 1000, height: 1500 }, 'SQM').chargeableQuantity, '3.000000');
    assert.equal(preview('glass', { ...sheetInput, width: 1, height: 1, pieces: 1 }, 'SQFT', '14400.0000').amount, '100.0000');
});

test('minimum, ceiling and wastage apply in order without changing actual quantity', () => {
    const result = preview('glass', { ...sheetInput, width: '24.1', minimumHeight: 37,
        roundUpTo: 3, wastagePercent: '5' }, 'SQFT');
    assert.equal(result.dimensions.width.chargeable, '27.000000');
    assert.equal(result.dimensions.height.chargeable, '39.000000');
    assert.equal(result.actualQuantity, '12.050000');
    assert.equal(result.chargeableQuantity, '15.356250');
});

test('aluminium lengths, frame perimeter, fractional conversion and half-up rounding', () => {
    assert.equal(preview('aluminium', barInput, 'RFT').chargeableQuantity, '6.000000');
    assert.equal(preview('aluminium', { ...sheetInput, mode: 'FRAME' }, 'FT').chargeableQuantity, '20.000000');
    assert.equal(preview('aluminium', sheetInput, 'RFT').amount, '1305.0000');
    assert.throws(() => validation('aluminium', { productId: '2', unit: 'FT', length: 2, pieces: 1 }));
    assert.equal(preview('aluminium', { ...barInput, unit: 'MTR', length: '0.0254' }, 'IN').chargeableQuantity, '2.000000');
    assert.equal(preview('aluminium', { ...barInput, length: 500, pieces: 1 }, 'MTR', '0.0001').amount, '0.0001');
    assert.equal(preview('aluminium', { ...barInput, length: 1, pieces: 1 }, 'MM', '999999999999999.9999').amount, '999999999999999.9999');
});

test('invalid or conflicting dimensions, unsupported units and overflow fail safely', () => {
    for (const extra of [{ width: '0' }, { height: 0.1 }, { unit: 'KG' }, { length: 2 }, { pieces: 1.5 },
        { businessId: 5 }, { wastagePercent: '100.01' }, { minimumWidth: '-5' }, { roundUpTo: 0 },
        { height: '0.1234567' }, { mode: 'FRAME' }, { price: 1 }]) {
        assert.throws(() => validation('glass', { ...sheetInput, ...extra }), { code: 'INVALID_MEASUREMENT' });
    }
    assert.throws(() => preview('aluminium', barInput, 'PCS'), { code: 'INVALID_MEASUREMENT_UNIT' });
    assert.throws(() => preview('glass', { ...sheetInput, width: '9999999999999', height: '9999999999999' },
        'SQFT'), { code: 'MEASUREMENT_OUT_OF_RANGE' });
});
