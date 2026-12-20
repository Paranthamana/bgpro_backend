const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const permission = require('../../middlewares/permission.middleware');
const AppError = require('../../shared/errors/app.error');
const controller = require('./subscription.controller');

// Recovery endpoints must remain accessible after expiry.
router.use(authenticate, tenant, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
router.get('/support', controller.support);
router.use((req, res, next) => {
    if (!req.context.isOwner) throw new AppError('PERMISSION_DENIED');
    next();
});
router.get('/current', permission('subscriptions.view'), controller.current);
router.get('/plans', permission('subscriptions.renew'), controller.plans);

module.exports = router;
