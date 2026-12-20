const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const db = require('../src/config/database');
const app = require('../src/app');
const { evaluate } = require('../src/modules/subscriptions/subscription.service');
const { issueToken, hashToken } = require('../src/shared/security/session-token');
const { startSession } = require('../src/modules/auth/auth.repository');
const { hashPassword } = require('../src/shared/security/password');

after(() => db.destroy());

test('access starts inclusively and stops at the earlier trial or subscription end', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const end = new Date('2026-01-08T00:00:00Z');
    const check = options => evaluate({
        startsAt: start, endsAt: end, trialEndsAt: end, checkedAt: start, status: 'TRIAL', ...options
    });
    assert.equal(check({}).daysRemaining, 7);
    assert.equal(check({ checkedAt: new Date(+start - 1) }).status, 'NOT_STARTED');
    assert.equal(check({ checkedAt: new Date(+end - 1) }).daysRemaining, 1);
    assert.equal(check({ checkedAt: end }).status, 'EXPIRED');
    assert.equal(check({ trialEndsAt: start }).accessAllowed, false);
    assert.equal(check({ cancelledAt: start }).accessAllowed, false);
    assert.equal(check({ status: 'ACTIVE', planCode: 'YEARLY', trialEndsAt: start }).accessAllowed, true);
    assert.equal(check({ status: 'ACTIVE', planCode: 'MONTHLY', checkedAt: end }).accessAllowed, false);
    assert.equal(evaluate(null).accessAllowed, false);
    for (const status of ['ACTIVE', 'SUSPENDED', 'CANCELLED', 'EXPIRED', 'UNKNOWN']) {
        assert.equal(check({ status }).accessAllowed, false);
    }
});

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

test('support, plan and status routes require authentication', async t => {
    const api = await client(t);
    for (const path of ['support', 'plans', 'current']) {
        assert.equal((await api(null, 'subscriptions/' + path)).http, 401);
    }
});

async function fixture(trx, passwordHash) {
    const add = async (table, row) => (await trx(table).insert(row))[0];
    const business_type_id = (await trx('business_types').where({ code: 'GLASS_HARDWARE' }).first()).id;
    const business_id = await add('businesses', {
        business_type_id, business_name: 'Subscription fixture', business_code: randomUUID().slice(0, 20)
    });
    const branch_id = await add('branches', { business_id, branch_code: 'MAIN',
        branch_name: 'Main', is_main_branch: true });
    const feature_id = (await trx('features').where({ code: 'MULTI_BRANCH' }).first()).id;
    await add('business_features', { business_id, feature_id, is_enabled: true });
    const role_id = await add('roles', { business_id, code: 'OWNER', name: 'Owner', is_system: true });
    const permissions = await trx('permissions').whereIn('module',
        ['branches', 'subscriptions', 'roles', 'permissions']).pluck('id');
    await trx('role_permissions').insert(permissions.map(permission_id => ({ business_id, role_id, permission_id })));
    const email = randomUUID() + '@example.invalid';
    const owner = await add('users', { business_id, branch_id, email, full_name: 'Owner',
        is_owner: true, password_hash: passwordHash });
    await add('user_roles', { business_id, role_id, user_id: owner });
    const staff = await add('users', { business_id, branch_id,
        email: randomUUID() + '@example.invalid', full_name: 'Staff' });
    const token = issueToken();
    const staffToken = issueToken();
    await startSession(trx, { business_id, user_id: owner }, hashToken(token));
    await startSession(trx, { business_id, user_id: staff }, hashToken(staffToken));
    return { business_id, email, token, staffToken };
}

test('MySQL trial expiry, support, restoration, plan filtering and concurrent branch caps', {
    skip: process.env.BGPRO_SUBSCRIPTION_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro29_test');
    process.env.SUPPORT_EMAIL = 'help@example.invalid';
    const api = await client(t);
    const password = randomUUID();
    const passwordHash = await hashPassword(password);
    const a = await db.transaction(trx => fixture(trx, passwordHash));
    const b = await db.transaction(trx => fixture(trx, passwordHash));
    const request = (...args) => api(a.token, ...args);
    const current = () => request('subscriptions/current');
    assert.equal((await current()).data.status, 'MISSING');
    assert.equal((await request('branches')).error.code, 'SUBSCRIPTION_INACTIVE');
    const active = () => db('subscriptions').where({ business_id: a.business_id }).whereNotNull('current_business_id');
    const now = interval => db.raw('UTC_TIMESTAMP(3) ' + interval);
    for (const { business_id } of [a, b]) {
        await db('subscriptions').insert({ business_id, status: 'TRIAL', amount: 0,
            starts_at: now('- INTERVAL 1 DAY'), ends_at: now('+ INTERVAL 6 DAY'),
            trial_ends_at: now('+ INTERVAL 6 DAY') });
    }
    assert.equal((await current()).data.daysRemaining, 6);
    assert.equal((await request('branches')).http, 200);
    assert.equal((await request('roles')).http, 200);
    await active().update({ trial_ends_at: now('- INTERVAL 1 SECOND') });
    assert.equal((await current()).data.status, 'EXPIRED');
    for (const [path, verb] of [['branches', 'GET'], ['branches', 'POST'], ['roles', 'GET'],
        ['roles/1', 'PATCH'], ['users/1/roles', 'PUT'], ['permissions', 'GET']]) {
        const denied = await request(path, verb);
        assert.equal(denied.http, 403);
        assert.equal(denied.error.code, 'SUBSCRIPTION_EXPIRED');
    }
    assert.equal((await request('auth/me')).data.subscription.accessAllowed, false);
    assert.equal((await api(b.token, 'branches')).http, 200);
    assert.equal((await request('subscriptions/current?businessId=' + b.business_id)).http, 403);
    assert.equal((await api(a.staffToken, 'subscriptions/current')).http, 403);
    assert.equal((await api(a.staffToken, 'subscriptions/plans')).http, 403);
    assert.equal((await api(a.staffToken, 'subscriptions/support')).data.email, process.env.SUPPORT_EMAIL);
    assert.equal((await request('auth/logout', 'POST')).http, 200);
    const login = await api(null, 'auth/login', 'POST', { email: a.email, password });
    assert.equal(login.http, 200);
    a.token = login.data.token;
    assert.equal((await request('branches')).http, 403);
    const plan = async (billing_cycle, is_active) => {
        const code = randomUUID();
        const [id] = await db('subscription_plans').insert({
            code, name: 'Fixture', billing_cycle, price: '1.2500', max_branches: 2, max_users: 4, is_active
        });
        return { id, code };
    };
    const monthly = await plan('MONTHLY', true);
    const yearly = await plan('YEARLY', true);
    const hidden = await plan('MONTHLY', false);
    const plans = (await request('subscriptions/plans')).data;
    assert.ok(plans.some(p => p.code === monthly.code && p.price === '1.2500'));
    assert.ok(plans.some(p => p.code === yearly.code && p.billingCycle === 'YEARLY'));
    assert.ok(!plans.some(p => p.code === hidden.code));
    assert.equal((await request('subscriptions/renew', 'POST', { status: 'ACTIVE' })).http, 404);
    assert.equal((await current()).data.accessAllowed, false);
    // Simulate a trusted operator recording a paid renewal outside the owner API.
    await active().update({ status: 'EXPIRED' });
    await db('subscriptions').insert({ business_id: a.business_id, subscription_plan_id: monthly.id,
        status: 'ACTIVE', amount: '1.2500', starts_at: db.fn.now(3), ends_at: now('+ INTERVAL 1 MONTH') });
    assert.equal((await current()).data.accessAllowed, true);
    assert.equal((await request('roles')).http, 200);
    const create = branchCode => request('branches', 'POST', { branchCode, branchName: branchCode });
    const pair = await Promise.all([create('NORTH'), create('WEST')]);
    assert.deepEqual(pair.map(r => r.http).sort(), [201, 409]);
    assert.equal(pair.find(r => r.http === 409).error.code, 'BRANCH_LIMIT_REACHED');
    const path = 'branches/' + pair.find(r => r.http === 201).data.id;
    assert.equal((await request(path + '/deactivate', 'PATCH')).http, 200);
    assert.equal((await create('SOUTH')).http, 201);
    assert.equal((await request(path + '/activate', 'PATCH')).error.code, 'BRANCH_LIMIT_REACHED');
    await active().update({ status: 'SUSPENDED' });
    assert.equal((await current()).data.status, 'SUSPENDED');
    assert.equal((await request('branches')).http, 403);
    assert.equal((await request('auth/logout', 'POST')).http, 200);
});
