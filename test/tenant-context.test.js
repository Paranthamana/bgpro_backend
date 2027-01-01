const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const resolve = require('../src/modules/access/access.service');
const tenant = require('../src/middlewares/tenant.middleware');
const branch = require('../src/middlewares/branch.middleware');
const permission = require('../src/middlewares/permission.middleware');
const feature = require('../src/middlewares/feature.middleware');
const errors = require('../src/middlewares/error.middleware');

const identity = { userId: 4, sessionId: 2 };
const session = {
    businessId: '9007199254740993', branchId: '7', branchStatus: 'ACTIVE',
    businessStatus: 'ACTIVE', typeActive: 1, userStatus: 'ACTIVE',
    expired: 0, isOwner: 1, businessTypeCode: 'GLASS_HARDWARE'
};

function repo(overrides = {}) {
    return {
        findSession: async () => ({ ...session, ...overrides }),
        features: async () => ['BILLING'],
        permissions: async () => ['billing.create']
    };
}

test('trusted IDs stay exact, client claims are ignored and access is immutable', async () => {
    const context = await resolve(repo(), { ...identity, businessId: 5, permissions: ['billing.cancel'] });
    assert.equal(context.businessId, session.businessId);
    assert.equal(context.branchId, '7');
    assert.deepEqual(context.permissions, ['billing.create']);
    assert.ok(Object.isFrozen(context));
    assert.throws(() => context.features.push('OFFLINE_SYNC'));
    assert.throws(() => context.permissions.push('billing.cancel'));
});

test('only authorized owners can select an active branch in their business for one request', async () => {
    const owner = {
        ...repo(), features: async () => ['MULTI_BRANCH'], permissions: async () => ['branches.view'],
        activeBranch: async (business, branch) => business === session.businessId && branch === '8'
    };
    assert.equal((await resolve(owner, identity, '8')).branchId, '8');
    assert.equal((await resolve(owner, identity)).branchId, '7');
    for (const value of ['9', '0', '8, 7', '-8', '18446744073709551616', '08']) {
        await assert.rejects(resolve(owner, identity, value), { code: 'BRANCH_ACCESS_DENIED' });
    }
    for (const changes of [
        { findSession: repo({ isOwner: 0 }).findSession },
        { permissions: async () => [] }, { features: async () => [] }
    ]) {
        await assert.rejects(resolve({ ...owner, ...changes }, identity, '8'), { code: 'BRANCH_ACCESS_DENIED' });
    }
});

test('reject invalid identity, inactive users, businesses, types and branches', async () => {
    for (const userId of [null, 0, -1, {}, '1e1', '18446744073709551616', Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(resolve(repo(), { ...identity, userId }), { code: 'INVALID_SESSION' });
    }
    for (const [fields, code] of [
        [{ userStatus: 'LOCKED' }, 'INVALID_SESSION'],
        [{ expired: 1 }, 'SESSION_EXPIRED'],
        [{ typeActive: 0 }, 'BUSINESS_INACTIVE'],
        [{ businessStatus: 'SUSPENDED' }, 'BUSINESS_INACTIVE'],
        [{ branchStatus: 'INACTIVE' }, 'BRANCH_ACCESS_DENIED']
    ]) await assert.rejects(resolve(repo(fields), identity), { code });
});

test('HTTP guards reject spoofing and require branch, readiness, entitlement and permission', async t => {
    const app = express();
    app.use(express.json());
    const ok = (req, res) => res.json({ id: req.context.businessId });
    app.post('/protected', tenant, ok);
    app.use((req, res, next) => {
        res.locals.verifiedIdentity = identity;
        next();
    });
    const guard = tenant.createTenantMiddleware;
    const ready = feature.createFeatureGuard(['BILLING', 'REPORTS']);
    app.post('/unassigned', guard(repo({ branchId: null })), branch, ok);
    app.post('/missing', (req, res, next) => {
        req.context = { permissions: ['billing.create'] };
        next();
    }, permission('billing.create'), ok);
    app.use(guard(repo()));
    app.post('/branches/:branchId', branch, ready('BILLING'), permission('billing.create'), ok);
    app.post('/unready', feature.createFeatureGuard([])('BILLING'), ok);
    app.post('/billing', feature('BILLING'), ok);
    app.post('/unentitled', ready('REPORTS'), ok);
    app.post('/owner', permission('billing.cancel'), ok);
    app.use(errors);
    const server = app.listen(0, '127.0.0.1');
    t.after(() => new Promise(done => server.close(done)));
    await once(server, 'listening');
    for (const [path, code, body = {}, headers = {}] of [
        ['/protected', 'AUTHENTICATION_REQUIRED', { verifiedIdentity: identity, context: session },
            { authorization: 'Bearer fixture', 'x-user-id': '4' }],
        ['/missing', 'AUTHENTICATION_REQUIRED'],
        ['/unassigned', 'BRANCH_ACCESS_DENIED'],
        ['/branches/8', 'BRANCH_ACCESS_DENIED'],
        ['/branches/7', 'BRANCH_ACCESS_DENIED', { branch_id: 8 }],
        ['/branches/7?businessId=3', 'TENANT_ACCESS_DENIED'],
        ['/branches/7', 'TENANT_ACCESS_DENIED', { business_id: 3 }],
        ['/branches/7', 'TENANT_ACCESS_DENIED', {}, { 'x-business-id': '3' }],
        ['/unready', 'FEATURE_DISABLED'],
        ['/billing', null],
        ['/billing', 'BRANCH_ACCESS_DENIED', {}, { 'x-branch-id': '8' }],
        ['/unentitled', 'FEATURE_DISABLED'],
        ['/owner', 'PERMISSION_DENIED'],
        ['/branches/7', null]
    ]) {
        const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body)
        });
        const json = await response.json();
        if (!code) {
            assert.equal(response.status, 200);
            assert.equal(json.id, session.businessId);
        } else {
            assert.equal(response.status, code === 'AUTHENTICATION_REQUIRED' ? 401 : 403, path);
            assert.equal(json.success, false);
            assert.equal(json.error.code, code, path);
        }
    }
});
