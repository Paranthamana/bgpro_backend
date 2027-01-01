const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const auth = require('../src/modules/admin/admin-auth.service');
const validate = require('../src/modules/admin/admin.validation');
const { issueToken, hashToken } = require('../src/shared/security/session-token');
const { startSession } = require('../src/modules/auth/auth.repository');

after(() => db.destroy());

async function client(t) {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(done => server.close(done)));
    return async (token, path, method = 'GET', body, key) => {
        const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/' + path, {
            method, headers: { 'Content-Type': 'application/json',
                ...(token && { Authorization: 'Bearer ' + token }), ...(key && { 'Idempotency-Key': key }) },
            body: JSON.stringify(body)
        });
        if (path.startsWith('admin/')) assert.equal(res.headers.get('cache-control'), 'no-store');
        const json = await res.json();
        assert.equal(json.success, res.ok);
        return { http: res.status, ...json };
    };
}

test('admin APIs reject missing or business-format credentials before any write', async t => {
    const api = await client(t);
    for (const [path, method] of [['dashboard'], ['auth/me'], ['auth/logout', 'POST'],
        ['plans'], ['plans', 'POST'], ['plans/1', 'PATCH'], ['businesses'], ['businesses/1'],
        ['businesses/1/status', 'PATCH'], ['businesses/1/features/BILLING', 'PUT'],
        ['businesses/1/trial/extend', 'POST'], ['businesses/1/subscriptions', 'POST'], ['audit-logs']]) {
        assert.equal((await api(null, 'admin/' + path, method)).http, 401);
        assert.equal((await api(issueToken(), 'admin/' + path, method)).http, 401);
    }
});

test('admin input requires exact prices, positive limits and retry keys', () => {
    for (const data of [{ price: 12.34 }, { price: '-1' }, { price: '0.12345' }, { maxUsers: 0 },
        { maxBranches: -1 }, { billingCycle: 'YEARLY' }, { adminId: 1 }]) {
        assert.throws(() => validate.plan(data, false), { code: 'INVALID_ADMIN_REQUEST' });
    }
    assert.throws(() => validate.period({ days: 7 }, true));
    assert.throws(() => validate.period({ days: 0 }, true, randomUUID()));
    assert.throws(() => validate.period({ planCode: 'TEST', amount: 1 }, false, randomUUID()));
    assert.throws(() => validate.status({ status: 'CLOSED' }));
});

test('isolated MySQL administration, audited changes, retry safety and token isolation', {
    skip: process.env.BGPRO_ADMIN_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.ok(/^bgpro30_test(?:_[0-9]+)?$/.test((await db.raw('SELECT DATABASE() AS name'))[0][0].name));
    const api = await client(t);
    const credentials = { email: randomUUID() + '@example.invalid', password: randomUUID() };
    await auth.bootstrap(credentials);
    await assert.rejects(auth.bootstrap(credentials), { code: 'ADMIN_CONFLICT' });
    const { id: business_type_id } = await db('business_types').where({ code: 'GLASS_HARDWARE' }).first();
    const [business_id] = await db('businesses').insert({
        business_type_id, business_code: 'TEST', business_name: 'Isolated fixture'
    });
    const [user_id] = await db('users').insert({ business_id, email: 'owner@example.invalid',
        full_name: 'Test', is_owner: true });
    const businessToken = issueToken();
    await db.transaction(trx => startSession(trx, { business_id, user_id }, hashToken(businessToken)));
    await db('subscriptions').insert({ business_id, status: 'TRIAL', amount: 0,
        starts_at: db.raw('UTC_TIMESTAMP(3) - INTERVAL 8 DAY'),
        ends_at: db.raw('UTC_TIMESTAMP(3) - INTERVAL 1 DAY'),
        trial_ends_at: db.raw('UTC_TIMESTAMP(3) - INTERVAL 1 DAY') });
    const login = () => api(null, 'admin/auth/login', 'POST', credentials);
    assert.equal((await api(businessToken, 'admin/dashboard')).http, 401);
    assert.equal((await api(null, 'admin/auth/login', 'POST',
        { ...credentials, password: randomUUID() })).http, 401);
    const first = await login();
    assert.equal(first.http, 200);
    const token = (await login()).data.token;
    const call = (...args) => api(token, 'admin/' + args[0], ...args.slice(1));
    assert.equal((await api(first.data.token, 'admin/dashboard')).http, 401);
    assert.equal((await api(token, 'auth/me')).http, 401);
    assert.equal((await call('auth/me')).data.email, credentials.email);
    assert.equal((await call('dashboard')).data.expiredSubscriptions, 1);
    assert.equal((await call('businesses')).data.items.length, 1);
    const path = 'businesses/' + business_id;
    const key = randomUUID();
    const extend = () => call(path + '/trial/extend', 'POST', { days: 3 }, key);
    const extensions = await Promise.all([extend(), extend()]);
    assert.equal(extensions[0].http, 200);
    assert.deepEqual(extensions[0].data, extensions[1].data);
    assert.equal(extensions[0].data.daysRemaining, 3);
    assert.equal((await call(path + '/trial/extend', 'POST', { days: 2 }, key)).http, 409);
    assert.equal((await call('dashboard')).data.activeTrials, 1);
    assert.equal((await call(path + '/status', 'PATCH', { status: 'SUSPENDED' })).http, 200);
    assert.equal((await api(businessToken, 'auth/me')).http, 403);
    assert.equal((await call('dashboard')).data.suspendedBusinesses, 1);
    await call(path + '/status', 'PATCH', { status: 'ACTIVE' });
    assert.equal((await api(businessToken, 'auth/me')).http, 200);
    const feature = path + '/features/';
    assert.equal((await call(feature + 'OFFLINE_SYNC', 'PUT', { enabled: true })).http, 403);
    assert.equal((await call(feature + 'MULTI_BRANCH', 'PUT', { enabled: true })).http, 200);
    assert.ok((await api(businessToken, 'auth/me')).data.features.includes('MULTI_BRANCH'));
    const hasCreation = async () => (await api(businessToken, 'auth/me')).data.features.includes('BRANCH_CREATION');
    assert.equal(await hasCreation(), false);
    for (const enabled of [true, false]) {
        assert.equal((await call(feature + 'BRANCH_CREATION', 'PUT', { enabled })).http, 200);
        assert.equal(await hasCreation(), enabled);
    }
    assert.equal((await call(feature + 'MULTI_BRANCH', 'PUT', { enabled: false })).http, 200);
    assert.ok(!(await api(businessToken, 'auth/me')).data.features.includes('MULTI_BRANCH'));
    const values = { name: 'Fixture', code: 'TEST', billingCycle: 'MONTHLY', price: '1.2500',
        maxUsers: 3, maxBranches: 2 };
    const plan = await call('plans', 'POST', values);
    assert.equal(plan.http, 201);
    assert.equal((await call('plans', 'POST', values)).http, 409);
    assert.equal((await call('plans')).data.items.length, 1);
    assert.equal((await call('plans/' + plan.data.id, 'PATCH', { maxUsers: 5 })).data.maxUsers, 5);
    const pay = (key, planCode = 'TEST') => call(path + '/subscriptions', 'POST', { planCode }, key);
    const activation = await pay(randomUUID());
    assert.equal(activation.http, 200);
    assert.equal(activation.data.status, 'ACTIVE');
    assert.equal(activation.data.maxUsers, 5);
    assert.equal(activation.data.maxBranches, 2);
    assert.ok(activation.data.daysRemaining >= 31);
    const retry = randomUUID();
    const renewals = await Promise.all([pay(retry), pay(retry)]);
    assert.equal(renewals[0].http, 200);
    assert.deepEqual(renewals[0].data, renewals[1].data);
    assert.ok(renewals[0].data.daysRemaining > activation.data.daysRemaining);
    assert.equal((await call('dashboard')).data.paidSubscriptions, 1);
    assert.equal((await call(path + '/trial/extend', 'POST', { days: 2 }, randomUUID())).http, 409);
    assert.equal((await call(path)).data.subscription.status, 'ACTIVE');
    assert.equal((await db('subscriptions').where({ business_id })).length, 3);
    assert.equal((await db('subscriptions').where({ business_id, status: 'ACTIVE' }).first()).amount, '1.2500');
    await call('plans/' + plan.data.id, 'PATCH', { isActive: false });
    assert.equal((await pay(randomUUID())).http, 404);
    assert.equal((await call(path)).data.subscription.accessAllowed, true);
    const yearly = await call('plans', 'POST', { ...values, code: 'YEAR', billingCycle: 'YEARLY' });
    assert.equal(yearly.http, 201);
    assert.equal((await pay(randomUUID(), 'YEAR')).http, 409);
    await db('subscriptions').where({ business_id, status: 'ACTIVE' }).update({
        starts_at: db.raw('UTC_TIMESTAMP(3) - INTERVAL 2 MONTH'),
        ends_at: db.raw('UTC_TIMESTAMP(3) - INTERVAL 1 MONTH')
    });
    const annual = await pay(randomUUID(), 'YEAR');
    assert.equal(annual.http, 200);
    assert.ok([365, 366].includes(annual.data.daysRemaining));
    // A failed audit insert must roll back the associated change.
    const service = require('../src/modules/admin/admin.service');
    await assert.rejects(service.status('999999', String(business_id), 'SUSPENDED'),
        { code: 'ER_NO_REFERENCED_ROW_2' });
    assert.equal((await call(path)).data.status, 'ACTIVE');
    const logs = (await call('audit-logs')).data.items;
    assert.equal(logs.filter(row => row.action === 'PAID_RENEWAL').length, 3);
    assert.equal(logs.filter(row => row.action === 'TRIAL_EXTEND').length, 1);
    assert.ok(!JSON.stringify(logs).includes(token) && !JSON.stringify(logs).includes(credentials.password));
    assert.equal((await call('auth/logout', 'POST')).http, 200);
    assert.equal((await call('dashboard')).http, 401);
    const last = (await login()).data.token;
    await db('super_admin_sessions').whereNull('revoked_at').update({ expires_at: db.fn.now(3) });
    assert.equal((await api(last, 'admin/dashboard')).http, 401);
    const active = (await login()).data.token;
    await db('super_admins').where({ email: credentials.email }).update({ status: 'DISABLED' });
    assert.equal((await api(active, 'admin/dashboard')).http, 401);
});
