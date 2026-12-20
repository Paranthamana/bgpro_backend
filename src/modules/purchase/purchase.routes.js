const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const AppError = require('../../shared/errors/app.error');
const controller = require('./purchase.controller');

router.use(authenticate, tenant, subscription, feature('PURCHASE'), permission('purchases.view'),
    permission('products.view_purchase_price'), (req, res, next) => {
        if (!req.context.branchId) throw new AppError('BRANCH_ACCESS_DENIED');
        res.set('Cache-Control', 'no-store');
        next();
    });
router.get('/', controller.list);
router.get('/:id', controller.get);
router.post('/', permission('purchases.create'), controller.save(false));
router.put('/:id', permission('purchases.update'), controller.save(true));
router.patch('/:id/receive', permission('purchases.receive'), controller.change('receive'));
router.patch('/:id/cancel', permission('purchases.cancel'), controller.change('cancel'));
router.patch('/:id/payment', permission('accounts.post'), controller.change('payment'));

module.exports = router;
