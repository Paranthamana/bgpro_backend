const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const validation = require('../src/modules/billing/invoice.validation');
const words = require('../src/modules/billing/invoice.words');
const { createDefaults } = require('../src/modules/products/product.repository');
const { issueToken, hashToken } = require('../src/shared/security/session-token');
const { startSession } = require('../src/modules/auth/auth.repository');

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

async function fixture(trx) {
    const add = async (table, row) => (await trx(table).insert(row))[0];
    const business_type_id = (await trx('business_types').where({ code: 'GLASS_HARDWARE' }).first()).id;
    const business_id = await add('businesses', {
        business_type_id, gst_enabled: true, gstin: '33ABCDE1234A1Z5', business_name: 'Fixture', business_code: randomUUID().slice(0, 20)
    });
    const branch_id = await add('branches', { business_id, branch_code: 'MAIN', branch_name: 'Main', is_main_branch: true });
    await add('subscriptions', { business_id, status: 'TRIAL', amount: 0, starts_at: trx.fn.now(3),
        ends_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 7 DAY') });
    const features = await trx('features').whereIn('code', ['INVENTORY', 'PURCHASE', 'NON_GST_BILLING', 'GST_BILLING', 'ACCOUNTS', 'BILLING', 'PRODUCT_MASTER', 'CUSTOMERS']);
    for (const feature of features) {
        await add('business_features', { business_id, feature_id: feature.id, is_enabled: true });
    }
    await createDefaults(trx, business_id);
    const permissions = await trx('permissions').whereIn('module', ['products', 'purchases', 'accounts', 'billing', 'business', 'customers']).select('id', 'code');
    async function user(code) {
        const user_id = await add('users', { business_id, branch_id, full_name: code,
            email: randomUUID() + '@example.invalid', is_owner: code === 'OWNER' });
        const role_id = await add('roles', { business_id, code, name: code });
        await add('user_roles', { business_id, role_id, user_id });
        const grants = permissions.filter(p => code === 'OWNER' || ['purchases.view'].includes(p.code));
        await trx('role_permissions').insert(grants.map(p => ({ business_id, role_id, permission_id: p.id })));
        const token = issueToken();
        await startSession(trx, { business_id, user_id }, hashToken(token));
        return token;
    }
    return { business_id, owner: await user('OWNER'), staff: await user('STAFF') };
}

test('purchase and sales copies reproduce GST, rounding and saved snapshots', {
    skip: process.env.BGPRO_INVOICE_TEST !== '1'
}, async t => {
    assert.ok(['127.0.0.1', 'localhost'].includes(db.client.config.connection.host));
    assert.equal((await db.raw('SELECT DATABASE() AS name'))[0][0].name, 'bgpro35_test');
    const api = await client(t);
    const a = await db.transaction(fixture);
    const b = await db.transaction(fixture);
    const owner = (...args) => api(a.owner, ...args);
    const staff = (...args) => api(a.staff, ...args);
    const other = (...args) => api(b.owner, ...args);
    const heading = 'Kumaran Frame Glass House & Aluminium';
    const business_id = a.business_id;
    const profile = { name: heading, state: 'Tamil Nadu', stateCode: '33', address: 'Sample street' };
    assert.equal((await staff('billing/profile', 'PUT', profile)).http, 403);
    assert.equal((await owner('billing/profile', 'PUT', profile)).http, 200);
    const [customerId] = await db('customers').insert({ business_id, party_number: 1, name: 'Test buyer' });
    const [supplierId] = await db('suppliers').insert({ business_id, party_number: 1, name: 'Test supplier',
        gstin: '33FGHIJ9876B1Z5', credit_limit: '8000' });
    const category = await db('categories').where({ business_id }).first();
    const products = [];
    for (const [i, price] of [440, 230, 90, 110].entries()) {
        const unit = await db('units').where({ business_id, code: i === 1 ? 'SET' : 'PCS' }).first();
        const [id] = await db('products').insert({ business_id, product_number: i + 1,
            name: ['Panel', 'A-section set', 'Short frame', 'Long frame'][i], category_id: category.id,
            unit_id: unit.id, hsn_code: '39252000', purchase_price: 50, selling_price: price, gst_percent: 18 });
        products.push(id);
    }
    const details = { placeOfSupply: 'Tamil Nadu', supplyStateCode: '33', vehicleNumber: 'TEST123' };
    const purchase = { supplierId, invoiceNumber: '3943', invoiceDate: '2026-10-30', taxMode: 'EXCLUSIVE',
        details: { ...details, irn: 'a'.repeat(64), acknowledgementNumber: '10001', acknowledgementDate: '2026-10-30',
            shipTo: { name: 'Warehouse', address: 'Test road' }, deliveryTerms: 'CASH' },
        items: products.map((productId, i) => ({ productId, quantity: 5, unitPrice: [400,180,93,120][i],
            description: 'Supplier line ' + (i + 1), gstPercent: 18 })) };
    const result = await owner('purchases', 'POST', purchase);
    assert.equal(result.http, 201, JSON.stringify(result.error));
    const doc = result.data.invoice;
    assert.equal(doc.billTo.name, heading);
    assert.equal(doc.shipTo.name, 'Warehouse');
    assert.equal(doc.seller.credit_limit, undefined);
    assert.equal(doc.items[0].description, 'Supplier line 1');
    assert.equal(doc.taxableAmount, '3965.0000');
    assert.equal(doc.cgst, '356.8500');
    assert.equal(doc.sgst, '356.8500');
    assert.equal(doc.taxInWords, 'INR Seven Hundred Thirteen and Seventy Paise Only');
    assert.equal(doc.roundOff, '0.3000');
    assert.equal(doc.total, '4679.0000');
    assert.equal(result.data.balance, doc.total);
    assert.equal((await owner('purchases/' + result.data.id + '/receive', 'PATCH', {version: 1})).data.invoice.irn, purchase.details.irn);
    const sale = { customerId, invoiceNumber: '50', invoiceDate: '2026-10-02', details,
        taxMode: 'EXCLUSIVE', items: products.map(productId => ({ productId, quantity: 4 })) };
    const url = 'billing/invoices';
    const preview = body => owner(url + '/preview', 'POST', body);
    const copy = await preview(sale);
    assert.equal(copy.http, 200, JSON.stringify(copy.error));
    assert.equal(copy.data.preview, true);
    assert.equal(copy.data.seller.name, heading);
    assert.equal(copy.data.taxableAmount, '3480.0000');
    assert.equal(copy.data.taxSummary.length, 1);
    assert.equal(copy.data.taxSummary[0].hsnCode, '39252000');
    assert.equal(copy.data.taxSummary[0].cgstPercent, '9.00000');
    assert.equal(copy.data.items[1].unitCode, 'SET');
    assert.equal(copy.data.items[0].purchasePrice, undefined);
    assert.equal(copy.data.cgst, '313.2000');
    assert.equal(copy.data.sgst, '313.2000');
    assert.equal(copy.data.gstAmount, '626.4000');
    assert.equal(copy.data.beforeRoundOff, '4106.4000');
    assert.equal(copy.data.roundOff, '-0.4000');
    assert.equal(copy.data.total, '4106.0000');
    const precise = await preview({ ...sale, details: { ...details, roundToRupee: false } });
    assert.equal(precise.data.total, '4106.4000');
    assert.equal(precise.data.roundOff, '0.0000');
    assert.equal(copy.data.amountInWords, 'INR Four Thousand One Hundred Six Only');
    assert.equal((await preview({ ...sale, details: { placeOfSupply: 'Karnataka', supplyStateCode: '29' } })).data.igst, '626.4000');
    assert.equal((await preview({ ...sale, taxMode: 'INCLUSIVE' })).data.total, '3480.0000');
    assert.equal((await preview({ ...sale, taxMode: 'NON_GST' })).data.gstAmount, '0.0000');
    assert.equal((await preview({ ...sale, total: 1 })).http, 400);
    assert.equal((await staff(url, 'POST', sale)).http, 403);
    assert.equal((await owner(url, 'POST', sale)).http, 400);
    const checkout = { ...sale, requestId: randomUUID(), payments: [{ method: 'CASH', amount: 4106 }] };
    assert.equal((await other(url, 'POST', checkout)).http, 400);
    const saved = await owner(url, 'POST', checkout);
    assert.equal(saved.http, 201, JSON.stringify(saved.error));
    assert.equal((await owner(url, 'POST', { ...checkout, requestId: randomUUID() })).http, 409);
    const reports = require('../src/modules/reports/report.service');
    const context = { businessId: business_id, branchId: (await db('branches').where({ business_id }).first()).id,
        permissions: ['reports.view'] };
    const tax = await reports.read(context, 'gst', { page: 1, limit: 25, group: 'year' });
    assert.equal(tax.items[0].inputGst, '713.7000');
    assert.equal(tax.items[0].outputGst, '626.4000');
    assert.equal(tax.items[0].difference, '-87.3000');
    const path = url + '/' + saved.data.id;
    assert.equal((await other(path)).http, 404);
    await db('products').where({ business_id }).update({ name: 'Changed', selling_price: 1 });
    await owner('billing/profile', 'PUT', { name: 'New name' });
    assert.deepEqual((await owner(path)).data, saved.data);
});

test('invoice access requires a session', async t => {
    const api = await client(t);
    for (const [method, path] of [['PUT', 'profile'], ['POST', 'invoices'], ['POST', 'invoices/preview'], ['GET', 'invoices/1']]) {
        assert.equal((await api(null, 'billing/' + path, method)).http, 401);
    }
});

test('invoice input rejects forged values, malformed references and invalid dates', () => {
    const details = { placeOfSupply: 'Test', supplyStateCode: '33' };
    for (const extra of [{ irn: 'bad' }, { supplyStateCode: '0' }, { supplyTime: '25:00' },
        { supplyDate: '2026-02-30' }, { seller: {} }, { shipTo: {} }]) {
        assert.throws(() => validation.details({ ...details, ...extra }, true), { code: 'INVALID_INVOICE' });
    }
    assert.throws(() => validation.sale({ details, invoiceNumber: '1', invoiceDate: '2026-12-01',
        customerId: '1', taxMode: 'EXCLUSIVE', items: [{ productId: 1, quantity: 1, unitPrice: 1 }] }));
    assert.equal(words(123456780000n), 'INR One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only');
});
