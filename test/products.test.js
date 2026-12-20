const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/products/product.validation');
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

test('catalogue rejects protected fields, invalid IDs and out-of-range decimal inputs', () => {
    for (const data of [{ sellingPrice: '-1' }, { sellingPrice: '2.00001' }, { gstPercent: '100.0001' },
        { purchasePrice: 1.234 }, { thicknessMm: '0' }, { minimumStock: '1.0000001' },
        { unitId: '1.5' }, { categoryId: '18446744073709551616' }, { business_id: 1 },
        { productCode: 'OTHER' }, { active: false }, { stock: 10 }, { barcode: 123 }]) {
        assert.throws(() => validation.details('products', data, false), { code: 'INVALID_CATALOGUE_INPUT' });
    }
    assert.throws(() => validation.details('units', { dimension: 'AREA' }, false));
    assert.throws(() => validation.query('products', { limit: '101' }));
    assert.throws(() => validation.details('products', {}, true));
});

test('all catalogue endpoints require a session', async t => {
    const api = await client(t);
    for (const resource of ['categories', 'units', 'products']) {
        for (const [method, suffix] of [['GET', ''], ['GET', '/1'], ['POST', ''], ['PATCH', '/1'],
            ['PATCH', '/1/activate'], ['PATCH', '/1/deactivate']]) {
            assert.equal((await api(null, resource + suffix, method)).http, 401);
        }
    }
});

async function fixture(trx) {
    const add = async (table, row) => (await trx(table).insert(row))[0];
    const business_type_id = (await trx('business_types').where({ code: 'GLASS_HARDWARE' }).first()).id;
    const business_id = await add('businesses', {
        business_type_id, business_name: 'Fixture', business_code: randomUUID().slice(0, 20)
    });
    const branch_id = await add('branches', { business_id, branch_code: 'MAIN', branch_name: 'Main', is_main_branch: true });
    await add('subscriptions', { business_id, status: 'TRIAL', amount: 0, starts_at: trx.fn.now(3),
        ends_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 7 DAY') });
    const feature_id = (await trx('features').where({ code: 'PRODUCT_MASTER' }).first()).id;
    await add('business_features', { business_id, feature_id, is_enabled: true });
    await createDefaults(trx, business_id);
    const permissions = await trx('permissions').whereIn('module', ['products', 'units', 'categories']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['products.view', 'products.update'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('MySQL product lifecycle, pricing visibility, exact measurements and tenant isolation', {
    skip: process.env.BGPRO_PRODUCT_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro32_test');
    const api = await client(t);
    const a = await db.transaction(fixture);
    const b = await db.transaction(fixture);
    const owner = (...args) => api(a.owner, ...args);
    const staff = (...args) => api(a.staff, ...args);
    const other = (...args) => api(b.owner, ...args);
    const units = (await owner('units')).data.items;
    const categories = (await owner('categories')).data.items;
    assert.equal(units.length, 12);
    assert.equal(categories.length, 5);
    const unit = code => units.find(u => u.code === code).id;
    const category = name => categories.find(c => c.name === name).id;
    const glass = { name: '5mm Clear Glass', categoryId: category('Glass'), unitId: unit('SQFT'),
        purchasePrice: '41.1234', sellingPrice: '64.5000', minimumStock: '10.000001',
        thicknessMm: '5.125', barcode: '000123', gstPercent: '0', hsnCode: '0012' };
    const create = data => owner('products', 'POST', data);
    const result = await create(glass);
    assert.equal(result.http, 201);
    const product = result.data;
    assert.equal(product.productCode, 'PRD000001');
    assert.equal(product.dimension, 'AREA');
    assert.equal(product.thicknessMm, '5.125000');
    assert.equal(product.purchasePrice, glass.purchasePrice);
    assert.equal(product.minimumStock, glass.minimumStock);
    assert.equal(product.hsnCode, '0012');
    const path = 'products/' + product.id;
    assert.equal((await create(glass)).http, 409);
    assert.equal((await other(path)).http, 404);
    assert.equal((await other(path, 'PATCH', { name: 'Other' })).http, 404);
    assert.equal((await other(path + '/deactivate', 'PATCH')).http, 404);
    assert.equal((await other('products', 'POST', glass)).http, 400);
    const otherUnit = (await other('units?q=SQFT')).data.items[0].id;
    const otherCategory = (await other('categories?q=Glass')).data.items[0].id;
    assert.equal((await other('products', 'POST', { ...glass, unitId: otherUnit, categoryId: otherCategory })).http, 201);
    assert.equal((await owner(path, 'PATCH', { categoryId: otherCategory })).http, 400);
    assert.equal((await owner(path, 'PATCH', { unitId: otherUnit })).http, 400);
    assert.equal((await staff('products', 'POST', glass)).http, 403);
    assert.equal((await staff(path, 'PATCH', { purchasePrice: null })).http, 403);
    for (const data of [(await staff(path)).data, (await staff('products?barcode=000123')).data.items[0],
        (await staff(path, 'PATCH', { brand: 'Fixture' })).data]) {
        assert.ok(!Object.hasOwn(data, 'purchasePrice'));
        assert.equal(data.sellingPrice, '64.5000');
    }
    assert.equal((await owner(path)).data.purchasePrice, glass.purchasePrice);
    const pair = await Promise.all([
        create({ name: 'Handle', sellingPrice: 10, categoryId: category('Hardware'), unitId: unit('PCS') }),
        create({ name: 'Section', sellingPrice: '12.35', categoryId: category('Aluminium'), unitId: unit('RFT') })
    ]);
    assert.deepEqual(pair.map(x => x.data.productCode).sort(), ['PRD000002','PRD000003']);
    assert.deepEqual(pair.map(x => x.data.dimension), ['COUNT', 'LENGTH']);
    assert.equal((await owner('products?limit=2')).data.hasMore, true);
    assert.equal((await owner('products?q=Clear&categoryId=' + glass.categoryId)).data.items.length, 1);
    assert.equal((await owner('products?q=PRD000001')).data.items[0].barcode, '000123');
    const refs = ['categories/' + glass.categoryId, 'units/' + glass.unitId];
    for (const ref of refs) assert.equal((await owner(ref + '/deactivate', 'PATCH')).http, 409);
    assert.equal((await owner(path + '/deactivate', 'PATCH')).data.active, false);
    assert.equal((await owner('products?status=INACTIVE')).data.items.length, 1);
    for (const ref of refs) {
        assert.equal((await owner(ref + '/deactivate', 'PATCH')).data.active, false);
        assert.equal((await owner(path + '/activate', 'PATCH')).http, 400);
        assert.equal((await owner(ref + '/activate', 'PATCH')).data.active, true);
    }
    assert.equal((await owner(path + '/activate', 'PATCH')).data.active, true);
    for (const [resource, data] of [['categories', { name: 'Tools' }],
        ['units', { code: 'bag', name: 'Bag', dimension: 'COUNT' }]]) {
        const added = await owner(resource, 'POST', data);
        assert.equal(added.http, 201);
        assert.equal((await owner(resource, 'POST', data)).http, 409);
        const url = resource + '/' + added.data.id;
        assert.equal((await owner(url, 'PATCH', { name: 'புதிய' })).http, 200);
        assert.equal((await owner(url)).data.name, 'புதிய');
        assert.equal((await other(url)).http, 404);
    }
    await db('business_features').where({ business_id: a.business_id }).update({ is_enabled: false });
    assert.equal((await owner('products')).error.code, 'FEATURE_DISABLED');
    await db('subscriptions').where({ business_id: b.business_id }).update({ status: 'EXPIRED' });
    assert.equal((await other('products')).error.code, 'SUBSCRIPTION_EXPIRED');
});
