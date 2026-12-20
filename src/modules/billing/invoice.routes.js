const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const AppError = require('../../shared/errors/app.error');
const controller = require('./invoice.controller');

router.use(authenticate, tenant, subscription, feature('BILLING'), (req, res, next) => {
    if (!req.context.branchId) throw new AppError('BRANCH_ACCESS_DENIED');
    res.set('Cache-Control', 'no-store');
    next();
});
router.put('/profile', permission('business.update'), controller.profile);
const sales = require('./sales.controller');
const view = permission('billing.view');
const create = [feature('PRODUCT_MASTER'), feature('CUSTOMERS'), permission('billing.create'),
    view, permission('products.view'), permission('customers.view')];
const resume = [feature('HOLD_BILLING'), ...create, permission('billing.resume')];
router.get('/invoices', view, sales.list(false));
router.get('/invoices/:id', view, sales.get);
router.get('/invoices/:id/print', view, permission('billing.print'), controller.print(false));
router.get('/invoices/:id/pdf', view, permission('billing.print'), controller.print(true));
router.post('/invoices/preview', ...create, sales.preview);
router.post('/invoices', ...create, sales.checkout(false));
router.post('/invoices/:id/payments', view, permission('accounts.post'), sales.collect);
router.get('/customers/:id/balance', view, permission('customers.view'), permission('accounts.view'), sales.balance);
router.post('/holds', feature('HOLD_BILLING'), ...create, permission('billing.hold'), sales.hold);
router.get('/holds', ...resume, sales.list(true));
router.get('/holds/:id', ...resume, sales.resume);
router.post('/holds/:id/checkout', ...resume, sales.checkout(true));
router.patch('/holds/:id/cancel', feature('HOLD_BILLING'), view, permission('billing.cancel'), sales.cancel);
module.exports = router;
