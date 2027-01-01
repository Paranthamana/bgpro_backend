const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const requireTenant = require('../../middlewares/tenant.middleware');
const requireSubscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const controller = require('./branch.controller');

router.use(authenticate, requireTenant, requireSubscription, feature('MULTI_BRANCH'));
router.get('/', permission('branches.view'), controller.list);
router.get('/:id', permission('branches.view'), controller.get);
router.post('/', feature('BRANCH_CREATION'), permission('branches.create'), controller.create);
router.patch('/:id', permission('branches.update'), controller.update);
// Both directions use the existing branch status permission.
router.patch('/:id/deactivate', permission('branches.deactivate'), controller.status('INACTIVE'));
router.patch('/:id/activate', permission('branches.deactivate'), controller.status('ACTIVE'));

module.exports = router;
