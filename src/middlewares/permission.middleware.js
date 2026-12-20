const AppError = require('../shared/errors/app.error');
const { getContext } = require('../shared/context/tenant.context');

module.exports = function requirePermission(code) {
    return (req, res, next) => {
        if (!getContext(req).permissions.includes(code)) throw new AppError('PERMISSION_DENIED');
        next();
    };
};
