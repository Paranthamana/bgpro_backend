const AppError = require('../shared/errors/app.error');
const { getContext } = require('../shared/context/tenant.context');

module.exports = function requireBranch(req, res, next) {
    if (!getContext(req).branchId) throw new AppError('BRANCH_ACCESS_DENIED');
    next();
};
