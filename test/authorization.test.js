const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const db = require('../src/config/database');
const repository = require('../src/modules/access/access.repository');
const resolve = require('../src/modules/access/access.service');

test('MySQL isolates grants and sessions across two tenants', {
    skip: process.env.BGPRO_ACCESS_TEST !== '1'
}, async t => {
    t.after(() => db.destroy());
    assert.ok(['localhost', '127.0.0.1'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro23_test');
    const trx = await db.transaction();
    try {
        const access = repository(trx);
        const lookup = async (table, code) => (await trx(table).where({ code }).first('id')).id;
        const add = async (table, row) => (await trx(table).insert(row))[0];
        const business_type_id = await lookup('business_types', 'GLASS_HARDWARE');
        async function fixture(code, grant, feature) {
            const business_id = await add('businesses', {
                business_code: code, business_name: code, business_type_id
            });
            const branch_id = await add('branches', { business_id, branch_code: 'MAIN', branch_name: code });
            const user_id = await add('users', {
                business_id, branch_id, full_name: code, email: code + '@example.invalid'
            });
            const role_id = await add('roles', { business_id, code: 'STAFF', name: 'Staff' });
            await add('user_roles', { business_id, role_id, user_id });
            await add('role_permissions', {
                business_id, role_id, permission_id: await lookup('permissions', grant)
            });
            await add('business_features', {
                business_id, feature_id: await lookup('features', feature), is_enabled: true
            });
            const sessionId = await add('user_sessions', {
                business_id, user_id, session_token_hash: randomBytes(32),
                expires_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 1 HOUR')
            });
            return { userId: user_id, sessionId, businessId: business_id, roleId: role_id };
        }

        const a = await fixture('ALPHA', 'billing.create', 'BILLING');
        const b = await fixture('BETA', 'reports.view', 'REPORTS');
        const read = () => resolve(access, a);
        assert.deepEqual((await read()).permissions, ['billing.create']);
        assert.deepEqual((await read()).features, ['BILLING']);
        assert.deepEqual((await resolve(access, b)).permissions, ['reports.view']);
        assert.deepEqual((await resolve(access, b)).features, ['REPORTS']);
        await assert.rejects(resolve(access, { ...a, userId: b.userId }), { code: 'INVALID_SESSION' });

        await trx('business_features').where({ business_id: a.businessId }).update({ is_enabled: false });
        await add('business_features', {
            business_id: a.businessId, feature_id: await lookup('features', 'OFFLINE_SYNC'), is_enabled: true
        });
        assert.deepEqual((await read()).features, []);
        await trx('roles').where({ id: a.roleId }).update({ is_active: false });
        assert.deepEqual((await read()).permissions, []);
        await trx('roles').where({ id: a.roleId }).update({ is_active: true });
        await trx('permissions').where({ code: 'billing.create' }).update({ is_active: false });
        assert.deepEqual((await read()).permissions, []);
        await trx('branches').where({ business_id: a.businessId }).update({ status: 'INACTIVE' });
        await assert.rejects(read(), { code: 'BRANCH_ACCESS_DENIED' });
        const change = fields => trx('user_sessions').where({ id: a.sessionId }).update(fields);
        await change({ expires_at: trx.raw('UTC_TIMESTAMP(3) - INTERVAL 1 SECOND') });
        await assert.rejects(read(), { code: 'SESSION_EXPIRED' });
        await change({ revoked_at: trx.fn.now() });
        await assert.rejects(read(), { code: 'INVALID_SESSION' });
        assert.deepEqual((await resolve(access, b)).permissions, ['reports.view']);
    } finally {
        await trx.rollback();
    }
    assert.equal(Number((await db('businesses').count('* as n').first()).n), 0);
});
