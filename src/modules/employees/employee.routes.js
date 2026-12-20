const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const limitLogin = require('../../middlewares/login-limit.middleware');
const email = require('../auth/email.controller');
const controller = require('./employee.controller');

router.use(authenticate, tenant, subscription, feature('EMPLOYEES'), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
router.post('/me/email/request', limitLogin, email.request('VERIFY_EMPLOYEE'));
router.post('/me/email/verify', limitLogin, email.verify('VERIFY_EMPLOYEE'));
router.get('/', permission('employees.view'), controller.list);
router.get('/:id', permission('employees.view'), controller.get);
router.post('/', permission('employees.create'), controller.create);
router.patch('/:id', permission('employees.update'), controller.update);
router.patch('/:id/branch', permission('employees.update'), feature('MULTI_BRANCH'), controller.transfer);
router.patch('/:id/activate', permission('employees.deactivate'), controller.status('ACTIVE'));
router.patch('/:id/deactivate', permission('employees.deactivate'), controller.status('INACTIVE'));
router.post('/:id/reset-password', permission('users.update'), controller.reset);
router.get('/:id/activity', permission('employees.view'), controller.activity);

module.exports = router;
