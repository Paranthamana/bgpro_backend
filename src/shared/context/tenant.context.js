const AppError = require('../errors/app.error');
const contexts = new WeakMap();

// Reject conflicting scope hints. Repositories always use the resolved IDs.
function checkScope(req, context) {
    for (const [key, code] of [['business', 'TENANT_ACCESS_DENIED'], ['branch', 'BRANCH_ACCESS_DENIED']]) {
        const expected = context[key + 'Id'];
        const values = [req.headers['x-' + key + '-id']];
        for (const source of [req.params, req.query, req.body]) {
            values.push(source?.[key + 'Id'], source?.[key + '_id']);
        }
        for (const value of values) {
            if (value === undefined) continue;
            if (!expected || (typeof value !== 'string' && !Number.isSafeInteger(value))
                || String(value) !== expected) throw new AppError(code);
        }
    }
}

function attachContext(req, context) {
    checkScope(req, context);
    Object.defineProperty(req, 'context', { value: context });
    contexts.set(req, context);
}

function getContext(req) {
    const context = contexts.get(req);
    if (!context) throw new AppError('AUTHENTICATION_REQUIRED');
    checkScope(req, context);
    return context;
}

module.exports = { attachContext, getContext };
