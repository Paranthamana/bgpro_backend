const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const requireSubscription = require('../../middlewares/subscription.middleware');
const permission = require('../../middlewares/permission.middleware');
const controller = require('./role.controller');

const guard = (...codes) => [authenticate, tenant, requireSubscription, ...codes.map(permission)];
router.get('/permissions', guard('permissions.view'), controller.catalogue);
router.get('/roles', guard('roles.view'), controller.list);
router.get('/roles/:id', guard('roles.view', 'permissions.view'), controller.get);
router.post('/roles', guard('roles.create', 'permissions.assign'), controller.create);
router.patch('/roles/:id', guard('roles.update'), controller.update);
router.put('/roles/:id/permissions', guard('permissions.assign', 'roles.update'), controller.permissions);
router.patch('/roles/:id/activate', guard('roles.deactivate'), controller.status(true));
router.patch('/roles/:id/deactivate', guard('roles.deactivate'), controller.status(false));
router.get('/users/:userId/roles', guard('roles.view'), controller.userRoles);
router.put('/users/:userId/roles', guard('roles.assign'), controller.assign);

module.exports = router;
