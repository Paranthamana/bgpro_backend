const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const controller = require('./measurement.controller');

for (const kind of ['glass', 'aluminium']) {
    router.post('/' + kind, authenticate, tenant, subscription,
        feature('PRODUCT_MASTER'), feature('MEASUREMENT_BILLING'),
        feature(kind.toUpperCase() + '_CALCULATION'),
        permission('products.view'), permission('billing.view'), controller(kind));
}

module.exports = router;
