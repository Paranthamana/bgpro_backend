const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const db = require('../src/config/database');
const app = require('../src/app');
const { query } = require('../src/modules/audit/audit.validation');
const audit = require('../src/modules/audit/audit.repository');

after(() => db.destroy());

test('business audit and CSV both require a session', async t => {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    for (const suffix of ['', '?format=csv']) {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/audit-logs' + suffix);
        assert.equal(response.status, 401);
        assert.equal((await response.json()).success, false);
    }
});

test('audit filters reject scope overrides, malformed cursors and unbounded downloads', () => {
    for (const input of [{ businessId: '1' }, { branchId: '2' }, { before: '0' }, { actorId: '18446744073709551616' },
        { format: 'pdf' }, { limit: '101' }, { action: ['LOGIN'] }, { entityId: '1' }, { to: '2026-02-29' },
        { from: '2026-12-01', to: '2026-11-01' }]) {
        assert.throws(() => query(input), { code: 'INVALID_AUDIT_FILTER' });
    }
    assert.equal(query({ before: '9007199254740993' }).before, '9007199254740993');
});

test('audit writes require a transaction and reject sensitive metadata', () => {
    assert.throws(() => audit.record(db, {}, 'LOGIN', 'USER', '1'), /Invalid audit write/);
    for (const field of ['password', 'token', 'email', 'memo', 'reason', 'request']) {
        assert.throws(() => audit.record({ isTransaction: true }, {}, 'LOGIN', 'USER', '1',
            { [field]: 'private' }), /Invalid audit write/);
    }
});
