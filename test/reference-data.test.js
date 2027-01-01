const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/config/database');
const app = require('../src/app');
const { once } = require('node:events');

after(() => db.destroy());

const catalogues = ['business_types', 'permissions', 'features'];
const expectedPermissions = `
products.view_purchase_price billing.discount billing.discount_limited reports.view_own reports.view_profit
dashboard.view
business.view business.update
branches.view branches.create branches.update branches.deactivate
users.view users.create users.update users.deactivate
employees.view employees.create employees.update employees.deactivate
roles.view roles.create roles.update roles.deactivate roles.assign
permissions.view permissions.assign
products.view products.create products.update products.deactivate
categories.view categories.create categories.update categories.deactivate
units.view units.create units.update units.deactivate
billing.view billing.create billing.hold billing.resume billing.cancel billing.print
purchases.view purchases.create purchases.update purchases.receive purchases.cancel
inventory.view inventory.adjust inventory.transfer
customers.view customers.create customers.update customers.deactivate
suppliers.view suppliers.create suppliers.update suppliers.deactivate
sales_returns.view sales_returns.create sales_returns.approve sales_returns.cancel
purchase_returns.view purchase_returns.create purchase_returns.approve purchase_returns.cancel
accounts.view accounts.post accounts.reverse
expenses.view expenses.create expenses.update expenses.approve expenses.cancel
reports.view reports.export
subscriptions.view subscriptions.renew
settings.view settings.update
audit_logs.view audit_logs.export
`.trim().split(/\s+/);

const activeFeatures = `
DASHBOARD BILLING PURCHASE INVENTORY PRODUCT_MASTER
CUSTOMERS SUPPLIERS ACCOUNTS REPORTS EMPLOYEES
MULTI_BRANCH BRANCH_CREATION GST_BILLING NON_GST_BILLING HOLD_BILLING CREDIT_SALES
SPLIT_PAYMENT SALES_RETURNS PURCHASE_RETURNS BARCODE_BILLING MEASUREMENT_BILLING
GLASS_CALCULATION ALUMINIUM_CALCULATION
`.trim().split(/\s+/);
const inactiveFeatures = ['BATCH_TRACKING', 'EXPIRY_TRACKING', 'OFFLINE_SYNC'];

test('business type names and availability', async () => {
    const rows = await db('business_types').select('code', 'name', 'is_active').orderBy('code');
    assert.deepEqual(rows, [
        { code: 'DEPARTMENTAL_STORE', name: 'Departmental Store', is_active: 0 },
        { code: 'GLASS_HARDWARE', name: 'Glass, Hardware & Aluminium', is_active: 1 },
        { code: 'HEALTHCARE', name: 'Healthcare / Medical Shop', is_active: 0 }
    ]);
});

test('permission codes, module and display names', async () => {
    const rows = await db('permissions').select('module', 'code', 'name');
    assert.deepEqual(rows.map(row => row.code).sort(), [...expectedPermissions].sort());
    for (const row of rows) {
        assert.equal(row.module, row.code.split('.')[0]);
        assert.ok(row.name.trim());
    }
});

test('feature catalogue and disabled future capabilities', async () => {
    const rows = await db('features').select('code', 'name', 'is_active');
    for (const [flag, expected] of [[1, activeFeatures], [0, inactiveFeatures]]) {
        const codes = rows.filter(row => row.is_active === flag).map(row => row.code);
        assert.deepEqual(codes.sort(), [...expected].sort());
    }
    assert.ok(rows.every(row => row.name.trim()));
});

test('all migrations applied', async () => {
    const [done, pending] = await db.migrate.list();
    assert.ok(done.length >= 13);
    assert.equal(pending.length, 0);
});

test('server and database health', async (t) => {
    const server = app.listen(0, '127.0.0.1');
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, 'listening');
    for (const [route, key, value] of [
        ['health', 'status', 'RUNNING'],
        ['health/db', 'database', 'CONNECTED']
    ]) {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/${route}`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.success, true);
        assert.equal(body.data[key], value);
    }
});

// Rerun writes only on a dedicated, migrated and seeded local test database.
test('repeat seeds preserve every row and ID without tenant writes', {
    skip: process.env.BGPRO_SEED_TEST !== '1'
}, async () => {
    const config = db.client.config.connection;
    assert.ok(['127.0.0.1', 'localhost'].includes(config.host));
    const [rows] = await db.raw('SELECT DATABASE() AS db_name');
    assert.equal(rows[0].db_name, 'bgpro22_test');
    const snapshot = async () => {
        const data = {};
        for (const table of catalogues) data[table] = await db(table).orderBy('code');
        return data;
    };
    const before = await snapshot();
    for (const file of ['001_business_types', '002_permissions', '003_features']) {
        await require('../src/database/seeds/' + file).seed(db);
    }
    assert.deepEqual(await snapshot(), before);
    for (const table of ['businesses', 'branches', 'users', 'roles', 'role_permissions',
        'user_roles', 'subscription_plans', 'subscriptions', 'user_sessions', 'business_features']) {
        assert.equal(Number((await db(table).count('* as n').first()).n), 0, table);
    }
});
