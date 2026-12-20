const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const nodemailer = require('nodemailer');
const app = require('../src/app');
const db = require('../src/config/database');
const service = require('../src/modules/auth/email.service');
const { login, authenticate } = require('../src/modules/auth/auth.service');
const { hashPassword } = require('../src/shared/security/password');

after(() => db.destroy());

async function client(t) {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(done => server.close(done)));
    return async (path, body) => {
        const result = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/auth/' + path,
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        assert.equal(result.headers.get('cache-control'), 'no-store');
        return { status: result.status, ...await result.json() };
    };
}

test('bad input and absent configuration fail closed without emailing', async t => {
    const post = await client(t);
    const original = process.env.EMAIL_OTP_KEY;
    delete process.env.EMAIL_OTP_KEY;
    t.after(() => { if (original !== undefined) process.env.EMAIL_OTP_KEY = original; });
    const email = 'test@example.invalid';
    assert.equal((await post('otp/request', { email: 'bad' })).status, 400);
    assert.equal((await post('forgot-password', { email })).status, 503);
    assert.equal((await post('otp/verify', { email, code: 123456 })).status, 401);
    assert.equal((await post('reset-password', { email, code: '123456', newPassword: 'short' })).status, 400);
});

test('verified email OTP, limits, single use and reset with isolated MySQL', {
    skip: process.env.BGPRO_EMAIL_TEST !== '1'
}, async t => {
    assert.ok(['localhost', '127.0.0.1'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro25_test');
    Object.assign(process.env, {
        SMTP_HOST: 'mail.example.invalid', SMTP_PORT: '587', SMTP_USER: 'test',
        SMTP_PASSWORD: randomUUID(), SMTP_FROM: 'sender@example.invalid',
        EMAIL_OTP_KEY: randomBytes(32).toString('hex')
    });
    const messages = [];
    let failDelivery = false;
    t.mock.method(nodemailer, 'createTransport', options => {
        assert.ok(options.requireTLS && options.tls.rejectUnauthorized);
        return { async sendMail(mail) {
            if (failDelivery) throw Error('simulated rejection');
            messages.push(mail);
        } };
    });
    const post = await client(t);
    const { id } = await db('business_types').where({ code: 'GLASS_HARDWARE' }).first();
    const [business_id] = await db('businesses').insert({
        business_name: 'Test', business_code: randomBytes(10).toString('hex'), business_type_id: id
    });
    const email = randomUUID() + '@example.invalid';
    const password = randomUUID();
    const [user_id] = await db('users').insert({
        business_id, full_name: 'Fixture', email, password_hash: await hashPassword(password)
    });
    const tick = () => new Promise(resolve => setImmediate(resolve));
    const code = async () => {
        await tick();
        assert.equal(messages.at(-1).to.address, email);
        return messages.at(-1).text.match(/\b\d{6}\b/)[0];
    };
    const challenge = (purpose = 'LOGIN') => db('email_challenges').where({ business_id, user_id, purpose });
    const age = () => challenge().update({ issued_at: db.raw('UTC_TIMESTAMP() - INTERVAL 2 MINUTE') });
    const missing = await post('otp/request', { email: 'missing@example.invalid' });
    assert.deepEqual(await post('otp/request', { email }), missing);
    assert.equal(messages.length, 0);
    await db('users').where({ id: user_id }).update({ email_verified_at: db.fn.now() });
    const accepted = await post('otp/request', { email });
    assert.equal(accepted.status, 202);
    assert.deepEqual(accepted, missing);
    const first = await code();
    await service.request(email, 'LOGIN');
    await tick();
    assert.equal(messages.length, 1);
    const verified = await post('otp/verify', { email, code: first });
    assert.equal(verified.status, 200);
    const invalid = { code: 'INVALID_EMAIL_CODE' };
    await assert.rejects(service.verify(email, 'LOGIN', first), invalid);
    await age();
    await service.request(email, 'LOGIN');
    const second = await code();
    const wrong = second === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) await assert.rejects(service.verify(email, 'LOGIN', wrong), invalid);
    await assert.rejects(service.verify(email, 'LOGIN', second), invalid);
    assert.equal((await challenge().first()).failures, 5);
    await age();
    await service.request(email, 'LOGIN');
    const third = await code();
    await challenge().update({ issued_at: db.raw('UTC_TIMESTAMP() - INTERVAL 6 MINUTE'),
        expires_at: db.raw('UTC_TIMESTAMP() - INTERVAL 1 MINUTE') });
    await assert.rejects(service.verify(email, 'LOGIN', third), invalid);
    await service.request(email, 'LOGIN');
    const fourth = await code();
    const pair = await Promise.allSettled([service.verify(email, 'LOGIN', fourth),
        service.verify(email, 'LOGIN', fourth)]);
    assert.equal(pair.filter(x => x.status === 'fulfilled').length, 1);
    const token = pair.find(x => x.status === 'fulfilled').value.token;
    await assert.rejects(authenticate(verified.data.token), { code: 'INVALID_SESSION' });
    await age();
    await service.request(email, 'LOGIN');
    const pending = await code();
    await age();
    await service.request(email, 'LOGIN');
    await tick();
    assert.equal(messages.length, 5);
    await assert.rejects(service.verify(email, 'RESET', pending, randomUUID()), invalid);
    assert.equal((await post('forgot-password', { email })).status, 202);
    const reset = await code();
    const newPassword = randomUUID();
    await authenticate(token);
    assert.equal((await post('reset-password', { email, code: reset, newPassword })).status, 200);
    await assert.rejects(authenticate(token), { code: 'INVALID_SESSION' });
    await assert.rejects(service.verify(email, 'RESET', reset, randomUUID()), invalid);
    await assert.rejects(service.verify(email, 'LOGIN', pending), invalid);
    await assert.rejects(login({ identifier: { email }, password }), { code: 'INVALID_CREDENTIALS' });
    assert.ok((await login({ identifier: { email }, password: newPassword })).token);
    failDelivery = true;
    await challenge().update({ window_start: db.raw('UTC_TIMESTAMP() - INTERVAL 2 HOUR') });
    await service.request(email, 'LOGIN');
    await tick();
    for (let i = 0; i < 40 && !(await challenge().first()).consumed_at; i++) {
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok((await challenge().first()).consumed_at);
});
