const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const grant = require('../../middlewares/permission.middleware');
const controller = require('./audit.controller');

router.get('/', authenticate, tenant, subscription, grant('audit_logs.view'), controller.list);
module.exports = router;
