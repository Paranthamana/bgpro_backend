const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const { hashPassword, verifyPassword } = require('../src/shared/security/password');
const { hashToken } = require('../src/shared/security/session-token');

after(() => db.destroy());

async function start(t) {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const close = () => new Promise(resolve => server.close(resolve));
    t.after(() => server.listening ? close() : undefined);
    async function request(path, token, body) {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/auth/' + path, {
            method: path === 'me' ? 'GET' : 'POST',
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
            body: JSON.stringify(body)
        });
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const json = await response.json();
        assert.equal(json.success, response.ok);
        return { status: response.status, ...json };
    }
    return { request, close };
}

test('password hashes are salted and reject incorrect or malformed credentials', async () => {
    const password = randomUUID();
    const encoded = await hashPassword(password);
    assert.ok(encoded !== await hashPassword(password));
    assert.ok(await verifyPassword(password, encoded));
    assert.equal(await verifyPassword(password + ' ', encoded), false);
    assert.equal(await verifyPassword(password, null), false);
});

test('password login accepts one identifier and normalizes mobile numbers', () => {
    const { credentials } = require('../src/modules/auth/auth.validation');
    const password = randomUUID();
    for (const mobile of ['9000000000', '+91 90000-00000']) {
        assert.equal(credentials({ mobile, password }).identifier.mobile, '+919000000000');
    }
    for (const input of [{ mobile: '123' }, { mobile: 9000000000 },
        { email: 'test@example.invalid', mobile: '9000000000' }]) {
        assert.throws(() => credentials({ ...input, password }), { code: 'INVALID_LOGIN_REQUEST' });
    }
});

test('auth routes reject missing and invalid inputs without a session', async t => {
    const { request } = await start(t);
    assert.equal((await request('me')).error.code, 'AUTHENTICATION_REQUIRED');
    assert.equal((await request('me', 'malformed')).error.code, 'INVALID_SESSION');
    assert.equal((await request('logout')).status, 401);
    assert.equal((await request('login', null, { email: [], password: {} })).status, 400);
});

test('persistent sessions, atomic replacement and logout in disposable MySQL', {
    skip: process.env.BGPRO_AUTH_TEST !== '1'
}, async t => {
    assert.ok(['localhost', '127.0.0.1'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro24_test');
    const type = await db('business_types').where({ code: 'GLASS_HARDWARE' }).first();
    const [business_id] = await db('businesses').insert({
        business_name: 'Test', business_code: randomBytes(10).toString('hex'), business_type_id: type.id
    });
    const email = randomUUID() + '@example.invalid';
    const mobile = '9' + String(require('node:crypto').randomInt(1e9)).padStart(9, '0');
    const password = randomUUID();
    const [userId] = await db('users').insert({
        business_id, full_name: 'Fixture', email, mobile: '+91' + mobile, password_hash: await hashPassword(password)
    });
    const first = await start(t);
    const login = (request, overrides = {}) => request('login', null, { email, password, ...overrides });
    const unknown = await login(first.request, { email: 'unknown@example.invalid' });
    const wrong = await login(first.request, { password: randomUUID() });
    assert.equal(unknown.status, 401);
    assert.deepEqual(unknown.error, wrong.error);
    const result = await login(first.request, { email: email.toUpperCase() });
    assert.equal(result.status, 200);
    const token = result.data.token;
    const row = await db('user_sessions').where({ user_id: userId }).first();
    assert.ok(row.session_token_hash.equals(hashToken(token)));
    await first.close();

    const { request } = await start(t);
    await db('user_sessions').where({ user_id: userId })
        .update({ last_activity_at: db.raw('UTC_TIMESTAMP() - INTERVAL 2 YEAR') });
    const me = await request('me', token);
    assert.equal(me.status, 200);
    assert.equal(me.data.userId, String(userId));
    assert.equal(me.data.businessId, String(business_id));
    assert.ok(!JSON.stringify(me).includes(token));
    assert.equal((await request('me')).status, 401);
    const bad = await request('login', null, { mobile, password: randomUUID() });
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.error, wrong.error);
    const byMobile = await request('login', null, { mobile, password });
    assert.equal(byMobile.status, 200);
    assert.equal((await request('me', byMobile.data.token)).data.userId, String(userId));
    assert.equal((await request('me', token)).status, 401);
    const both = await Promise.all([login(request), request('login', null, { mobile, password })]);
    assert.ok(both.every(response => response.status === 200));
    assert.equal((await request('me', token)).status, 401);
    const tokens = both.map(response => response.data.token);
    const states = await Promise.all(tokens.map(value => request('me', value)));
    assert.deepEqual(states.map(value => value.status).sort(), [200, 401]);
    const current = tokens[states.findIndex(value => value.status === 200)];
    assert.equal((await request('logout', token)).status, 401);
    assert.equal((await request('me', current)).status, 200);
    await db('users').where({ id: userId }).update({ status: 'LOCKED' });
    assert.equal((await request('me', current)).status, 401);
    assert.equal((await login(request)).status, 401);
    assert.equal((await request('logout', current)).status, 200);
    assert.equal((await request('me', current)).status, 401);
    assert.equal((await db('user_sessions').where({ user_id: userId }).whereNull('revoked_at')).length, 0);
});

test('login rate limit returns 429', async t => {
    const { request } = await start(t);
    let response;
    for (let i = 0; i < 11; i++) response = await request('login', null, {});
    assert.equal(response.status, 429);
});
