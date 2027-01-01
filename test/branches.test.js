const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const app = require('../src/app');
const db = require('../src/config/database');
const { issueToken, hashToken } = require('../src/shared/security/session-token');
const { startSession } = require('../src/modules/auth/auth.repository');
const validation = require('../src/modules/branches/branch.validation');

after(() => db.destroy());

async function start(t) {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(done => server.close(done)));
    return async (token, method = 'GET', path = '', body) => {
        const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/branches' + path, {
            method, headers: { 'Content-Type': 'application/json',
                ...(token && { Authorization: 'Bearer ' + token }) },
            body: JSON.stringify(body)
        });
        const json = await res.json();
        assert.equal(json.success, res.ok);
        return { http: res.status, ...json };
    };
}

test('branch input rejects invalid IDs and protected fields', () => {
    for (const id of ['0', '-1', '1.1', '1e3', '18446744073709551616']) {
        assert.throws(() => validation.id(id), { code: 'INVALID_BRANCH' });
    }
    assert.equal(validation.id('18446744073709551615'), '18446744073709551615');
    for (const body of [{}, { status: 'INACTIVE' }, { business_id: 1 }, { isMainBranch: false },
        { branchName: ' ' }, { branchCode: 'bad code' }, { mobile: '123' }, { city: {} }]) {
        assert.throws(() => validation.details(body), { code: 'INVALID_BRANCH' });
    }
    assert.throws(() => validation.details({ branchName: 'shop' }, true));
});

test('all branch operations require authentication', async t => {
    const api = await start(t);
    for (const [method, path] of [['GET', ''], ['GET', '/1'], ['POST', ''], ['PATCH', '/1'],
        ['PATCH', '/1/activate'], ['PATCH', '/1/deactivate']]) {
        const result = await api(null, method, path);
        assert.equal(result.http, 401);
        assert.equal(result.error.code, 'AUTHENTICATION_REQUIRED');
    }
});

test('MySQL branch lifecycle, role checks, tenant and employee isolation', {
    skip: process.env.BGPRO_BRANCH_TEST !== '1'
}, async t => {
    assert.ok(['localhost', '127.0.0.1'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro27_test');
    const api = await start(t);
    async function setup(trx) {
        const add = async (table, row) => (await trx(table).insert(row))[0];
        const business_type_id = (await trx('business_types').where({ code: 'GLASS_HARDWARE' }).first()).id;
        const business_id = await add('businesses', {
            business_type_id, business_name: 'Fixture', business_code: randomUUID().slice(0, 20)
        });
        const main = await add('branches', {
            business_id, branch_name: 'Main', branch_code: 'MAIN', is_main_branch: true
        });
        await add('subscriptions', { business_id, status: 'TRIAL', amount: 0, starts_at: trx.fn.now(3),
            ends_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 7 DAY') });
        const feature_id = (await trx('features').where({ code: 'MULTI_BRANCH' }).first()).id;
        await add('business_features', { business_id, feature_id, is_enabled: true });
        const permissions = await trx('permissions').where({ module: 'branches' }).pluck('id');
        async function user(code, branch_id) {
            const user_id = await add('users', { business_id, branch_id, is_owner: code === 'OWNER',
                email: randomUUID() + '@example.invalid', full_name: code });
            const role_id = await add('roles', { business_id, code, name: code });
            await add('user_roles', { business_id, user_id, role_id });
            await trx('role_permissions').insert(permissions.map(permission_id => ({
                business_id, role_id, permission_id
            })));
            const token = issueToken();
            await startSession(trx, { business_id, user_id }, hashToken(token));
            return token;
        }
        return { business_id, main, owner: await user('OWNER', main),
            staff: await user('STAFF', main), unassigned: await user('UNASSIGNED', null) };
    }
    const a = await db.transaction(setup);
    const b = await db.transaction(setup);
    const create = (token, branchCode) => api(token, 'POST', '', { branchCode, branchName: ' New shop ' });
    const update = (token, id, body) => api(token, 'PATCH', '/' + id, body);
    const change = (id, action) => api(a.owner, 'PATCH', '/' + id + '/' + action);
    const access = token => api(token, 'GET', '?withAccess=1');
    assert.equal((await access(a.owner)).data.canCreate, false);
    assert.equal((await create(a.owner, 'east')).error.code, 'FEATURE_DISABLED');
    const creation = await db('features').where({ code: 'BRANCH_CREATION' }).first();
    const enable = business_id => db('business_features').insert({ business_id, feature_id: creation.id, is_enabled: true });
    await enable(a.business_id);
    assert.equal((await access(a.owner)).data.canCreate, true);
    assert.equal((await access(a.staff)).data.canCreate, false);
    assert.equal((await create(b.owner, 'east')).error.code, 'FEATURE_DISABLED');
    await enable(b.business_id);
    const pair = await Promise.all([create(a.owner, 'east'), create(a.owner, 'EAST')]);
    assert.deepEqual(pair.map(x => x.http).sort(), [201, 409]);
    const east = pair.find(x => x.http === 201).data;
    assert.equal(east.branchCode, 'EAST');
    assert.equal(east.branchName, 'New shop');
    assert.equal(east.isMainBranch, false);
    assert.equal((await create(b.owner, 'EAST')).http, 201);
    assert.equal((await api(a.owner)).data.length, 2);
    assert.equal((await api(a.staff)).data.length, 1);
    assert.equal((await api(a.unassigned)).http, 403);
    assert.equal((await api(a.owner, 'GET', '/' + b.main)).http, 404);
    assert.equal((await update(a.owner, b.main, { city: 'Forbidden' })).http, 404);
    assert.equal((await change(b.main, 'deactivate')).http, 404);
    assert.equal((await api(a.owner, 'GET', '?businessId=' + b.business_id)).http, 403);
    assert.equal((await api(a.staff, 'GET', '/' + east.id)).http, 403);
    assert.equal((await update(a.staff, east.id, { city: 'Forbidden' })).http, 403);
    assert.equal((await create(a.staff, 'WEST')).http, 403);
    assert.equal((await update(a.staff, a.main, { isMainBranch: true })).http, 403);
    assert.equal((await api(a.staff, 'PATCH', '/' + a.main + '/deactivate')).http, 403);
    assert.equal((await update(a.staff, a.main, { city: 'Chennai' })).data.city, 'Chennai');
    assert.equal((await update(a.owner, east.id, { branchCode: 'MAIN' })).http, 409);
    assert.equal((await update(a.owner, east.id, { status: 'INACTIVE' })).http, 400);
    assert.equal((await update(a.owner, east.id, { city: 'Madurai', postalCode: '625001' })).http, 200);
    assert.equal((await api(a.owner, 'GET', '/' + east.id)).data.city, 'Madurai');
    assert.equal((await change(a.main, 'deactivate')).error.code, 'MAIN_BRANCH_REQUIRED');
    assert.equal((await change(east.id, 'deactivate')).data.status, 'INACTIVE');
    assert.equal((await change(east.id, 'deactivate')).http, 200);
    assert.equal((await update(a.owner, east.id, { isMainBranch: true })).http, 409);
    assert.equal((await change(east.id, 'activate')).data.status, 'ACTIVE');
    const west = (await create(a.owner, 'WEST')).data;
    const transfers = await Promise.all([east, west].map(row =>
        update(a.owner, row.id, { isMainBranch: true })));
    assert.ok(transfers.every(result => result.http === 200));
    const mains = (await api(a.owner)).data.filter(row => row.isMainBranch);
    assert.equal(mains.length, 1);
    const owner = await db('users').where({ business_id: a.business_id, is_owner: true }).first();
    assert.equal(String(owner.branch_id), mains[0].id);
    assert.equal((await change(a.main, 'deactivate')).http, 200);
    assert.equal((await api(a.staff)).http, 403);
    assert.equal((await change(a.main, 'activate')).http, 200);
    assert.equal((await api(a.staff)).http, 200);
    assert.equal((await api(a.owner, 'DELETE', '/' + east.id)).http, 404);
    await db('roles').where({ business_id: a.business_id, code: 'OWNER' }).update({ is_active: false });
    assert.equal((await api(a.owner)).error.code, 'PERMISSION_DENIED');
    await db('business_features').where({ business_id: a.business_id }).update({ is_enabled: false });
    assert.equal((await api(a.staff)).error.code, 'FEATURE_DISABLED');
    assert.equal((await api(b.owner)).data.length, 2);
});
