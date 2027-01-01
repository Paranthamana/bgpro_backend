const resolveAccess = require('../modules/access/access.service');
const createRepository = require('../modules/access/access.repository');
const { attachContext } = require('../shared/context/tenant.context');
const db = require('../config/database');

// Authentication supplies res.locals.verifiedIdentity after verifying a credential.
// No HTTP field populates this value.
function createTenantMiddleware(repository) {
    return async function requireTenant(req, res, next) {
        const context = await resolveAccess(repository, res.locals.verifiedIdentity, req.headers['x-branch-id']);
        attachContext(req, context);
        next();
    };
}

module.exports = createTenantMiddleware(createRepository(db));
module.exports.createTenantMiddleware = createTenantMiddleware;
