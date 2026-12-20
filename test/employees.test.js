const { test, after } = require('node:test');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { randomBytes, randomInt, randomUUID } = require('node:crypto');
const nodemailer = require('nodemailer');
const db = require('../src/config/database');
const app = require('../src/app');
const { issueToken, hashToken } = require('../src/shared/security/session-token');
const { startSession } = require('../src/modules/auth/auth.repository');
const { login } = require('../src/modules/auth/auth.service');
const validation = require('../src/modules/employees/employee.validation');

after(() => db.destroy());

function details(assignedBranchId) {
    return { assignedBranchId, mobile: '9' + String(randomInt(1e9)).padStart(9, '0'),
        fullName: 'Employee', password: randomUUID() };
}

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

test('employee input requires a branch, mobile and password and rejects privileged fields', () => {
    const input = details('1');
    assert.equal(validation.profile(input, true).values.mobile, '+91' + input.mobile);
    for (const change of [{ assignedBranchId: 0 }, { status: 'ACTIVE' }, { email: 'bad' },
        { mobile: null }, { password: 'short' }, { roleIds: [1, '1'] }, { is_owner: true },
        { business_id: 3 }, { employeeCode: 'EMP001' }, { preferredLanguage: 'XX' }]) {
        assert.throws(() => validation.profile({ ...input, ...change }, true));
    }
});

test('employee APIs require authentication', async t => {
    const api = await client(t);
    for (const [method, suffix] of [['GET',''], ['GET','/1'], ['POST',''], ['PATCH','/1'],
        ['PATCH','/1/branch'], ['PATCH','/1/deactivate'], ['PATCH','/1/activate'],
        ['POST','/1/reset-password'], ['GET','/1/activity'], ['POST','/me/email/request'],
        ['POST','/me/email/verify']]) {
        assert.equal((await api(null, 'employees' + suffix, method)).http, 401);
    }
});

async function fixture(trx) {
    const add = async (table, row) => (await trx(table).insert(row))[0];
    const business_type_id = (await trx('business_types').where({ code: 'GLASS_HARDWARE' }).first()).id;
    const business_id = await add('businesses', {
        business_type_id, business_name: 'Test', business_code: randomUUID().slice(0, 20)
    });
    const branch = code => add('branches', { business_id, branch_code: code, branch_name: code,
        is_main_branch: code === 'MAIN', status: code === 'OFF' ? 'INACTIVE' : 'ACTIVE' });
    const main = await branch('MAIN'), other = await branch('OTHER'), inactive = await branch('OFF');
    const user_id = await add('users', { business_id, branch_id: main, full_name: 'Owner',
        email: randomUUID() + '@example.invalid', is_owner: true });
    const role = code => add('roles', { business_id, code, name: code });
    const owner = await role('OWNER'), manager = await role('MANAGER'), cashier = await role('CASHIER');
    await add('user_roles', { business_id, user_id, role_id: owner });
    for (const p of await trx('permissions').select('id', 'code')) {
        await add('role_permissions', { business_id, permission_id: p.id, role_id: owner });
        if (p.code.startsWith('employees.')) {
            await add('role_permissions', { business_id, permission_id: p.id, role_id: manager });
        }
        if (p.code === 'billing.create') {
            await add('role_permissions', { business_id, permission_id: p.id, role_id: cashier });
        }
    }
    for (const code of ['MULTI_BRANCH', 'EMPLOYEES']) {
        const feature_id = (await trx('features').where({ code }).first()).id;
        await add('business_features', { business_id, feature_id, is_enabled: true });
    }
    const subscription_plan_id = await add('subscription_plans', {
        code: randomUUID(), name: 'Test', price: '1.0000', billing_cycle: 'MONTHLY', max_users: 5
    });
    await add('subscriptions', { business_id, subscription_plan_id, status: 'ACTIVE', amount: '1.0000',
        starts_at: trx.fn.now(3), ends_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 1 MONTH') });
    const token = issueToken();
    await startSession(trx, { business_id, user_id }, hashToken(token));
    return { business_id, main, other, inactive, user_id, owner, manager, cashier, token };
}

test('MySQL employees, verified email, transfers, live sessions and five seats plus owner', {
    skip: process.env.BGPRO_EMPLOYEE_TEST !== '1'
}, async t => {
    assert.ok(['localhost', '127.0.0.1'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro31_test');
    Object.assign(process.env, { SMTP_HOST: 'mail.example.invalid', SMTP_PORT: '587', SMTP_USER: 'test',
        SMTP_PASSWORD: randomUUID(), SMTP_FROM: 'test@example.invalid', EMAIL_OTP_KEY: randomBytes(32).toString('hex') });
    const emails = [];
    t.mock.method(nodemailer, 'createTransport', () => ({ async sendMail(mail) { emails.push(mail); } }));
    const api = await client(t);
    const a = await db.transaction(fixture), b = await db.transaction(fixture);
    const owner = (suffix = '', method, body) => api(a.token, 'employees' + suffix, method, body);
    const create = input => owner('', 'POST', input);
    const input = { ...details(a.main), email: randomUUID() + '@example.invalid', roleIds: [a.manager, a.cashier] };
    for (const change of [{ roleIds: [b.manager] }, { roleIds: [a.owner] },
        { assignedBranchId: b.main }, { assignedBranchId: a.inactive }]) {
        assert.ok([400, 403].includes((await create({ ...input, ...change })).http));
    }
    assert.equal((await owner()).data.items.length, 0);
    const created = await create(input);
    assert.equal(created.http, 201);
    const { id, employeeCode } = created.data;
    assert.equal(employeeCode, 'EMP001');
    assert.equal(created.data.emailVerifiedAt, null);
    assert.ok(!JSON.stringify(created).includes('password'));
    assert.equal((await create({ ...input, email: null })).http, 409);
    assert.equal((await create({ ...details(a.main), email: input.email })).http, 409);
    const path = '/' + id;
    assert.equal((await owner('/' + a.user_id)).http, 404);
    assert.equal((await api(b.token, 'employees' + path)).http, 404);
    assert.equal((await api(b.token, 'employees' + path + '/deactivate', 'PATCH')).http, 404);
    const first = await api(null, 'auth/login', 'POST', { mobile: input.mobile, password: input.password });
    assert.equal(first.http, 200);
    const worker = (url, method, body) => api(first.data.token, url, method, body);
    assert.ok((await worker('auth/me')).data.permissions.includes('billing.create'));
    assert.equal((await worker('employees' + path, 'PATCH', { fullName: 'Edit' })).http, 403);
    assert.equal((await worker('employees' + path + '/activity')).http, 403);
    const email = input.email;
    await worker('employees/me/email/request', 'POST', { email });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(emails.length, 1);
    const code = emails[0].text.match(/\b\d{6}\b/)[0];
    assert.equal((await api(b.token, 'employees/me/email/verify', 'POST', { email, code })).http, 401);
    assert.equal((await worker('employees/me/email/verify', 'POST', { email, code })).http, 200);
    assert.ok((await owner(path)).data.emailVerifiedAt);
    assert.equal((await owner(path, 'PATCH', { fullName: 'Updated', preferredLanguage: 'ta' })).data.fullName, 'Updated');
    assert.equal((await owner(path + '/branch', 'PATCH', { assignedBranchId: b.other })).http, 403);
    assert.equal((await owner(path + '/branch', 'PATCH', { assignedBranchId: a.other })).http, 200);
    assert.equal((await worker('auth/me')).http, 401);
    const second = await api(null, 'auth/login', 'POST', { email, password: input.password });
    assert.equal(second.http, 200);
    assert.equal((await api(second.data.token, 'auth/me')).data.branchId, String(a.other));
    const newPassword = randomUUID();
    assert.equal((await owner(path + '/reset-password', 'POST', { newPassword })).http, 200);
    assert.equal((await api(second.data.token, 'auth/me')).http, 401);
    await assert.rejects(login({ identifier: { email }, password: input.password }), { code: 'INVALID_CREDENTIALS' });
    const third = await login({ identifier: { email }, password: newPassword });
    const activity = (await owner(path + '/activity')).data.items;
    assert.equal(activity.length, 3);
    assert.equal(activity.filter(row => row.active).length, 1);
    assert.ok(!JSON.stringify(activity).includes('token'));
    const deactivate = () => owner(path + '/deactivate', 'PATCH');
    const activate = () => owner(path + '/activate', 'PATCH');
    assert.equal((await deactivate()).http, 200);
    assert.equal((await api(third.token, 'auth/me')).http, 401);
    await assert.rejects(login({ identifier: { email }, password: newPassword }), { code: 'INVALID_CREDENTIALS' });
    assert.equal((await activate()).data.employeeCode, employeeCode);
    for (let i = 0; i < 3; i++) assert.equal((await create(details(a.main))).http, 201);
    const pair = await Promise.all([create(details(a.main)), create(details(a.main))]);
    assert.deepEqual(pair.map(x => x.http).sort(), [201, 409]);
    assert.equal(pair.find(x => x.http === 409).error.code, 'EMPLOYEE_LIMIT_REACHED');
    assert.equal((await owner()).data.items.length, 5);
    const fourth = await login({ identifier: { email }, password: newPassword });
    assert.equal((await api(fourth.token, 'employees')).data.items.length, 1);
    assert.equal((await owner(path, 'PATCH', { email: null })).data.emailVerifiedAt, null);
    assert.equal((await api(fourth.token, 'auth/me')).http, 401);
    await deactivate();
    assert.equal((await create(details(a.main))).data.employeeCode, 'EMP006');
    assert.equal((await activate()).error.code, 'EMPLOYEE_LIMIT_REACHED');
    await db('business_features').where({ business_id: a.business_id }).update({ is_enabled: false });
    assert.equal((await owner()).error.code, 'FEATURE_DISABLED');
    assert.equal((await api(b.token, 'employees')).data.items.length, 0);
});
