const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const branch = require('../../middlewares/branch.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const controller = require('./inventory.controller');

router.use(authenticate, tenant, branch, subscription, feature('INVENTORY'), permission('inventory.view'),
    (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
router.get('/stock', controller.list('stock'));
router.get('/low-stock', controller.list('low'));
router.get('/movements', controller.list('history'));
router.post('/opening', permission('inventory.adjust'), controller.record('OPENING'));
router.post('/adjustments', permission('inventory.adjust'), controller.record('ADJUST'));
router.post('/damage', permission('inventory.adjust'), controller.record('DAMAGE'));
router.get('/transfer-destinations', feature('MULTI_BRANCH'), permission('inventory.transfer'), controller.destinations);
router.post('/transfers', feature('MULTI_BRANCH'), permission('inventory.transfer'), controller.record('TRANSFER_OUT'));

module.exports = router;
