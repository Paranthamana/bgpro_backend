const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/parties/party.validation');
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

test('all customer and supplier endpoints require a session', async t => {
    const api = await client(t);
    for (const resource of ['customers', 'suppliers']) {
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
    const features = await trx('features').whereIn('code', ['CUSTOMERS', 'SUPPLIERS', 'ACCOUNTS']);
    for (const feature of features) {
        await add('business_features', { business_id, feature_id: feature.id, is_enabled: true });
    }
    const permissions = await trx('permissions').whereIn('module', ['customers', 'suppliers', 'accounts']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['customers.view', 'customers.create', 'customers.update'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('MySQL customers and suppliers, financial permissions, tenant isolation and lifecycle', {
    skip: process.env.BGPRO_PARTY_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro33_test');
    const api = await client(t);
    const a = await db.transaction(fixture);
    const b = await db.transaction(fixture);
    const owner = (...args) => api(a.owner, ...args);
    const staff = (...args) => api(a.staff, ...args);
    const other = (...args) => api(b.owner, ...args);
    for (const resource of ['customers', 'suppliers']) {
        const input = { name: 'குமரன்', contactPerson: 'Test', mobile: '98765 43210',
            email: 'Test@example.invalid', gstin: '33abcde1234f1z5', address: 'Fixture Street',
            city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001',
            openingBalance: resource === 'customers' ? '10.1234' : '-10.1234',
            creditLimit: '900719925474099.1234', creditDays: 30 };
        const result = await owner(resource, 'POST', input);
        assert.equal(result.http, 201);
        const row = result.data;
        assert.equal(row.code, resource === 'customers' ? 'CUS000001' : 'SUP000001');
        assert.equal(row.mobile, '+919876543210');
        assert.equal(row.email, 'test@example.invalid');
        assert.equal(row.gstin, input.gstin.toUpperCase());
        assert.equal(row.openingBalance, input.openingBalance);
        assert.equal(row.creditLimit, input.creditLimit);
        assert.equal(row.creditDays, 30);
        assert.equal((await owner(resource, 'POST', input)).http, 409);
        assert.equal((await other(resource, 'POST', input)).http, 201);
        const path = resource + '/' + row.id;
        assert.equal((await other(path)).http, 404);
        assert.equal((await other(path, 'PATCH', { name: 'Other' })).http, 404);
        assert.equal((await other(path + '/deactivate', 'PATCH')).http, 404);
        assert.equal((await owner(path)).data.name, input.name);
        assert.equal((await owner(resource + '?q=98765')).data.items.length, 1);
        assert.equal((await owner(resource + '?q=' + row.code)).data.items[0].id, row.id);
        assert.equal((await owner(path, 'PATCH', { email: null, creditDays: 45 })).data.email, null);
        assert.equal((await owner(path + '/deactivate', 'PATCH')).data.active, false);
        assert.equal((await owner(resource)).data.items.length, 0);
        assert.equal((await owner(resource + '?status=INACTIVE')).data.items.length, 1);
        assert.equal((await owner(path + '/activate', 'PATCH')).data.active, true);
        if (resource === 'customers') {
            for (const item of [(await staff(path)).data, (await staff(resource)).data.items[0],
                (await staff(path, 'PATCH', { city: 'Salem' })).data]) {
                for (const key of ['openingBalance', 'creditDays', 'creditLimit']) assert.ok(!(key in item));
            }
            assert.equal((await staff(resource, 'POST', input)).http, 403);
            assert.equal((await staff(path, 'PATCH', { creditLimit: null })).http, 403);
            assert.equal((await staff(path + '/deactivate', 'PATCH')).http, 403);
            assert.equal((await staff(resource, 'POST', { name: 'Customer' })).http, 201);
        } else assert.equal((await staff(resource)).http, 403);
        const concurrent = await Promise.all(['A', 'B'].map(name => owner(resource, 'POST', { name })));
        assert.equal(new Set(concurrent.map(x => x.data.code)).size, 2);
        assert.equal((await owner(resource + '?limit=1')).data.hasMore, true);
    }
    const disable = async code => db('business_features').where({ business_id: a.business_id })
        .whereIn('feature_id', db('features').select('id').where({ code })).update({ is_enabled: false });
    await disable('ACCOUNTS');
    assert.ok(!('creditLimit' in (await owner('customers')).data.items[0]));
    assert.equal((await owner('customers', 'POST', { name: 'X', creditDays: 1 })).error.code, 'FEATURE_DISABLED');
    await disable('SUPPLIERS');
    assert.equal((await owner('suppliers')).error.code, 'FEATURE_DISABLED');
    assert.equal((await owner('customers')).http, 200);
    await db('subscriptions').where({ business_id: b.business_id }).update({ status: 'EXPIRED' });
    assert.equal((await other('customers')).error.code, 'SUBSCRIPTION_EXPIRED');
});

test('reject invalid contacts, money, identifiers and protected fields', () => {
    for (const input of [{}, { name: null }, { name: ' ' }, { mobile: '123' }, { email: 'invalid' },
        { gstin: '123456789012345' }, { creditLimit: '-1' }, { openingBalance: 1.1 },
        { openingBalance: '1.00001' }, { creditLimit: '1000000000000000' }, { creditDays: -1 },
        { creditDays: 65536 }, { businessId: 1 }, { code: 'CUS1' }, { active: false }]) {
        assert.throws(() => validation.details(input, false), { code: 'INVALID_PARTY_INPUT' });
    }
    assert.throws(() => validation.details({ city: 'Salem' }, true));
    assert.throws(() => validation.id('18446744073709551616'));
    assert.throws(() => validation.query({ limit: '101' }));
    assert.throws(() => validation.empty({ name: 'x' }));
});
