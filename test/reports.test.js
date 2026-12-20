const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const app = require('../src/app');
const db = require('../src/config/database');
const csv = require('../src/modules/reports/report.csv');
const { query } = require('../src/modules/reports/report.validation');

after(() => db.destroy());

test('reports require authenticated access, including downloads', async t => {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    for (const type of ['sales','purchases','employees','stock','low-stock','gst','profit-loss',
        'dashboard','customer-outstanding','supplier-outstanding']) {
        const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/reports/' + type;
        const res = await fetch(url + '?format=csv');
        assert.equal(res.status, 401);
        assert.equal((await res.json()).success, false);
    }
});

test('report filters reject scope overrides, impossible dates and unsupported grouping', () => {
    for (const input of [{ userId: '1' }, { branchId: '1' }, { from: '2026-02-29' }, { limit: '101' },
        { from: '2026-12-01', to: '2026-11-30' }, { group: 'quarter' }, { format: ['json','csv'] }]) {
        assert.throws(() => query('sales', input), { code: 'INVALID_REPORT_INPUT' });
    }
    assert.throws(() => query('stock', { to: '2026-01-01' }));
    assert.throws(() => query('customer-outstanding', { from: '2026-01-01' }));
    assert.equal(query('gst', { group: 'month' }).group, 'month');
});

test('CSV quotes text, neutralizes formulas and preserves negative amounts and null profit', () => {
    const text = csv('customer-outstanding', { items: [{ partyId: '5', name: '  =A1,"X"\nline', outstanding: '-8.0000' }] });
    assert.ok(text.includes('"\'  =A1,""X""\nline","-8.0000"'));
    assert.ok(csv('profit-loss', { grossProfit: null, netProfit: null }).endsWith('"",""\r\n'));
    assert.ok(csv('sales', { items: [] }).includes('period,documents,gross,returned,net'));
});
