const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomInt, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const nodemailer = require('nodemailer');
const app = require('../src/app');
const db = require('../src/config/database');
const service = require('../src/modules/business/signup.service');
const validation = require('../src/modules/business/signup.validation');

after(() => db.destroy());

function details() {
    return {
        email: randomUUID() + '@example.invalid', mobile: '9' + String(randomInt(1e9)).padStart(9, '0'),
        fullName: 'Test Owner', password: randomUUID(), businessTypeCode: 'GLASS_HARDWARE',
        businessName: 'Test Glass', branchName: 'Test Branch', signupToken: randomBytes(32).toString('base64url')
    };
}

test('signup accepts only owner fields and validates contact and password', () => {
    const input = details();
    const result = validation.registration({ ...input, businessId: 77, status: 'ACTIVE', permissions: ['*'] });
    assert.equal(result.mobile, '+91' + input.mobile);
    for (const field of ['businessId', 'permissions', 'status']) assert.ok(!(field in result));
    for (const change of [{ mobile: '123' }, { email: 'bad' }, { password: 'short' },
        { fullName: ' ' }, { signupToken: {} }, { gstEnabled: true }]) {
        assert.throws(() => validation.registration({ ...input, ...change }));
    }
    assert.throws(() => service.register({ ...input, businessTypeCode: 'HEALTHCARE' }),
        { code: 'BUSINESS_TYPE_UNAVAILABLE' });
});

test('verified signup, atomic owner setup, duplicate prevention and first login', {
    skip: process.env.BGPRO_SIGNUP_TEST !== '1'
}, async t => {
    assert.ok(['localhost', '127.0.0.1'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro26_test');
    Object.assign(process.env, {
        SMTP_HOST: 'mail.example.invalid', SMTP_PORT: '587', SMTP_USER: 'fixture',
        SMTP_PASSWORD: randomUUID(), SMTP_FROM: 'sender@example.invalid',
        EMAIL_OTP_KEY: randomBytes(32).toString('hex')
    });
    const messages = [];
    t.mock.method(nodemailer, 'createTransport', () => ({
        async sendMail(message) { messages.push(message); }
    }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(done => server.close(done)));
    const api = async (path, body, token) => {
        const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/auth/' + path, {
            method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }
        });
        assert.equal(res.headers.get('cache-control'), 'no-store');
        return { status: res.status, ...await res.json() };
    };
    const readCode = async email => {
        await new Promise(resolve => setImmediate(resolve));
        const message = messages.at(-1);
        assert.equal(message.to.address, email);
        assert.match(message.subject, /verify your email/);
        return message.text.match(/\b\d{6}\b/)[0];
    };
    const count = async table => Number((await db(table).count('* as n').first()).n);
    const before = await count('businesses');
    const owner = details();
    const { email, password } = owner;
    assert.equal((await api('signup/request', { email })).status, 202);
    const code = await readCode(email);
    await service.request(email);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(messages.length, 1);
    assert.equal(await count('businesses'), before);
    const wrong = code === '000000' ? '123456' : '000000';
    assert.equal((await api('signup/verify', { email, code: wrong })).status, 401);
    const proof = await api('signup/verify', { email, code });
    assert.equal(proof.status, 200);
    owner.signupToken = proof.data.signupToken;
    await assert.rejects(service.verify(email, code), { code: 'INVALID_EMAIL_CODE' });
    const bad = await api('signup', { ...owner, email: details().email });
    assert.equal(bad.status, 401);
    const pair = await Promise.all([api('signup', owner), api('signup', owner)]);
    assert.deepEqual(pair.map(x => x.status).sort(), [201, 401]);
    const result = pair.find(x => x.status === 201).data;
    assert.ok(!result.token);
    assert.equal(Date.parse(result.trial.endsAt) - Date.parse(result.trial.startsAt), 7 * 86400000);
    const user = await db('users').where({ email }).first();
    const scope = { business_id: user.business_id };
    assert.ok(user.email_verified_at && user.is_owner);
    assert.equal(user.mobile_verified_at, null);
    assert.ok(user.password_hash !== password);
    assert.equal((await db('businesses').where({ id: user.business_id }).first()).business_code, result.businessCode);
    assert.equal((await db('branches').where({ ...scope, id: user.branch_id }).first()).is_main_branch, 1);
    assert.equal((await db('subscriptions').where(scope).first()).status, 'TRIAL');
    assert.equal((await db('user_sessions').where(scope)).length, 0);
    const login = await api('login', { email, password });
    assert.equal(login.status, 200);
    const me = await api('me', null, login.data.token);
    assert.equal(me.status, 200);
    assert.equal(me.data.businessId, String(user.business_id));
    assert.equal(me.data.branchId, String(user.branch_id));
    assert.equal(me.data.permissions.length, 85);
    assert.equal((await db('categories').where(scope)).length, 5);
    assert.equal((await db('units').where(scope)).length, 12);
    assert.equal((await db('products').where(scope)).length, 0);
    assert.deepEqual((await db('roles').where(scope).pluck('code')).sort(),
        ['ACCOUNTANT', 'CASHIER', 'MANAGER', 'OWNER']);
    assert.equal((await db('user_roles').where(scope)).length, 1);
    assert.equal(me.data.features.length, 22);
    assert.ok(me.data.features.includes('GLASS_CALCULATION'));
    assert.ok(!me.data.features.includes('BATCH_TRACKING'));
    const duplicate = details();
    await service.request(duplicate.email);
    duplicate.signupToken = (await service.verify(duplicate.email, await readCode(duplicate.email))).signupToken;
    const tables = ['businesses', 'branches', 'users', 'roles', 'role_permissions', 'user_roles',
        'subscriptions', 'business_features'];
    const counts = () => Promise.all(tables.map(count));
    const snapshot = await counts();
    await assert.rejects(service.register(validation.registration({ ...duplicate, mobile: owner.mobile })),
        { code: 'SIGNUP_CONFLICT' });
    assert.deepEqual(await counts(), snapshot);
    await service.register(validation.registration(duplicate));
    assert.equal(await count('businesses'), before + 2);
    const blocked = details().email;
    await service.request(blocked);
    const original = await readCode(blocked);
    for (let i = 0; i < 5; i++) {
        await assert.rejects(service.verify(blocked, original === '000000' ? '111111' : '000000'),
            { code: 'INVALID_EMAIL_CODE' });
    }
    await assert.rejects(service.verify(blocked, original), { code: 'INVALID_EMAIL_CODE' });
});
