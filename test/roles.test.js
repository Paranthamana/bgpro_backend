const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const app = require('../src/app');
const db = require('../src/config/database');
const { issueToken, hashToken } = require('../src/shared/security/session-token');
const { startSession } = require('../src/modules/auth/auth.repository');
const { createDefaults } = require('../src/modules/roles/role.repository');
const validation = require('../src/modules/roles/role.validation');
const policy = require('../src/modules/roles/role.policy');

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

test('role validation rejects unsafe IDs, duplicate grants and privileged fields', () => {
    for (const roleIds of [[1, '1'], [null], [0], ['1e3'], ['18446744073709551616'], [{}]]) {
        assert.throws(() => validation.roleIds({ roleIds }), { code: 'INVALID_ROLE_REQUEST' });
    }
    for (const permissions of [['*'], ['a.b', 'a.b'], 'roles.assign', [42]]) {
        assert.throws(() => validation.permissions({ permissions }), { code: 'INVALID_ROLE_REQUEST' });
    }
    for (const data of [{ businessId: 2 }, { is_system: true }, { code: 'OWNER' }, { active: true }]) {
        assert.throws(() => validation.details(data), { code: 'INVALID_ROLE_REQUEST' });
    }
    for (const role of policy.defaults) assert.ok(role.permissions.every(policy.delegable));
});

test('role and permission APIs require a verified session', async t => {
    const api = await client(t);
    for (const [method, path] of [['GET', 'roles'], ['GET', 'permissions'], ['POST', 'roles'],
        ['GET', 'roles/1'], ['PATCH', 'roles/1'], ['PATCH', 'roles/1/activate'],
        ['PATCH', 'roles/1/deactivate'], ['PUT', 'roles/1/permissions'],
        ['GET', 'users/1/roles'], ['PUT', 'users/1/roles']]) {
        assert.equal((await api(null, path, method)).http, 401);
    }
});

async function fixture(trx) {
    const add = async (name, data) => (await trx(name).insert(data))[0];
    const business_type_id = (await trx('business_types').where({ code: 'GLASS_HARDWARE' }).first()).id;
    const business_id = await add('businesses', {
        business_type_id, business_name: 'Test', business_code: randomUUID().slice(0, 20)
    });
    const branch_id = await add('branches', { business_id, branch_code: 'MAIN',
        branch_name: 'Main', is_main_branch: true });
    await add('subscriptions', { business_id, status: 'TRIAL', amount: 0, starts_at: trx.fn.now(3),
        ends_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 7 DAY') });
    const feature_id = (await trx('features').where({ code: 'MULTI_BRANCH' }).first()).id;
    await add('business_features', { business_id, feature_id, is_enabled: true });
    async function user(is_owner) {
        const user_id = await add('users', { business_id, branch_id, is_owner,
            email: randomUUID() + '@example.invalid', full_name: 'Test' });
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return { id: String(user_id), token };
    }
    const owner = await user(true);
    const staff = await user(false);
    const role_id = await add('roles', { business_id, code: 'OWNER', name: 'Owner', is_system: true });
    const permissions = await trx('permissions').where({ is_active: true }).select('id', 'code');
    await trx('role_permissions').insert(permissions.map(p => ({ business_id, role_id, permission_id: p.id })));
    await add('user_roles', { business_id, role_id, user_id: owner.id });
    await createDefaults(trx, business_id, permissions);
    return { owner, staff, business_id };
}

test('MySQL custom roles, live permissions, owner protection and tenant isolation', {
    skip: process.env.BGPRO_ROLE_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro28_test');
    const api = await client(t);
    const a = await db.transaction(fixture);
    const b = await db.transaction(fixture);
    const call = (...args) => api(a.owner.token, ...args);
    const employee = (...args) => api(a.staff.token, ...args);
    const roles = (await call('roles')).data;
    assert.equal(roles.length, 4);
    const id = code => roles.find(role => role.code === code).id;
    const owner = id('OWNER');
    const cashier = id('CASHIER');
    const detail = async role => (await call('roles/' + role)).data.permissions;
    assert.ok((await detail(cashier)).includes('billing.discount_limited'));
    assert.ok(!(await detail(cashier)).includes('billing.cancel'));
    assert.ok(!(await detail(cashier)).includes('products.view_purchase_price'));
    assert.ok((await detail(id('MANAGER'))).includes('inventory.adjust'));
    assert.ok((await detail(id('ACCOUNTANT'))).includes('reports.view_profit'));
    const catalogue = (await call('permissions')).data;
    assert.equal(catalogue.length, 85);
    assert.equal(catalogue.find(row => row.code === 'roles.assign').assignable, false);
    const create = { code: 'counter', name: 'Counter', permissions: ['branches.view'] };
    const result = await call('roles', 'POST', create);
    assert.equal(result.http, 201);
    const custom = result.data.id;
    assert.equal(result.data.code, 'COUNTER');
    assert.equal((await call('roles', 'POST', create)).http, 409);
    const foreign = (await api(b.owner.token, 'roles', 'POST', create)).data.id;
    assert.equal((await call('roles/' + foreign)).http, 404);
    assert.equal((await call('roles/' + foreign, 'PATCH', { name: 'Other' })).http, 404);
    assert.equal((await call('roles/' + custom, 'PATCH', { name: 'Front counter' })).data.name, 'Front counter');
    const path = 'users/' + a.staff.id + '/roles';
    const assign = roleIds => call(path, 'PUT', { roleIds });
    const grant = (role, permissions) => call('roles/' + role + '/permissions', 'PUT', { permissions });
    assert.equal((await call('users/' + b.staff.id + '/roles', 'PUT', { roleIds: [custom] })).http, 404);
    assert.equal((await call('users/' + a.owner.id + '/roles', 'PUT', { roleIds: [] })).http, 403);
    assert.equal((await assign([owner])).http, 403);
    assert.equal((await grant(owner, [])).http, 403);
    assert.equal((await call('roles/' + owner + '/deactivate', 'PATCH')).http, 403);
    assert.equal((await call('roles/' + owner, 'PATCH', { name: 'Changed' })).http, 403);
    assert.equal((await employee('branches')).http, 403);
    assert.equal((await assign([custom, cashier])).data.length, 2);
    assert.equal((await employee('branches')).http, 200);
    assert.equal((await employee(path, 'PUT', { roleIds: [owner] })).http, 403);
    assert.equal((await assign([foreign, cashier])).http, 400);
    assert.equal((await call(path)).data.length, 2);
    for (const code of ['roles.assign', 'subscriptions.renew', 'unknown.view']) {
        assert.equal((await grant(custom, [code])).http, 400);
    }
    assert.deepEqual(await detail(custom), ['branches.view']);
    assert.equal((await call('roles/' + custom + '/deactivate', 'PATCH')).http, 200);
    assert.equal((await employee('branches')).http, 403);
    assert.equal((await assign([custom])).http, 400);
    assert.equal((await call('roles/' + custom + '/activate', 'PATCH')).http, 200);
    assert.equal((await employee('branches')).http, 200);
    assert.equal((await grant(custom, [])).http, 200);
    assert.equal((await employee('branches')).http, 403);
    assert.equal((await grant(cashier, ['customers.view'])).http, 200);
    assert.deepEqual((await employee('auth/me')).data.permissions, ['customers.view']);
    assert.equal((await assign([])).http, 200);
    assert.deepEqual((await employee('auth/me')).data.permissions, []);
    const both = await Promise.all([assign([custom]), assign([cashier])]);
    assert.ok(both.every(x => x.http === 200));
    assert.equal((await call(path)).data.length, 1);
    assert.equal((await api(b.owner.token, 'roles/' + foreign)).data.name, 'Counter');
});
