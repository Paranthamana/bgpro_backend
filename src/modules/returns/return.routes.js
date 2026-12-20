const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const branch = require('../../middlewares/branch.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const controller = require('./return.controller');

for (const sale of [true, false]) {
    const resource = sale ? 'sales_returns' : 'purchase_returns';
    const api = require('express').Router();
    const handlers = controller(sale);
    api.use(authenticate, tenant, branch, subscription, feature(resource.toUpperCase()),
        feature(sale ? 'BILLING' : 'PURCHASE'), permission(sale ? 'billing.view' : 'purchases.view'),
        permission(resource + '.view'), (req, res, next) => {
            res.set('Cache-Control', 'no-store');
            next();
        });
    if (!sale) api.use(permission('products.view_purchase_price'));
    api.get('/', handlers.list);
    api.get('/:id', handlers.get);
    api.post('/', permission(resource + '.create'), handlers.create);
    for (const action of ['approve', 'cancel']) {
        api.patch('/:id/' + action, permission(resource + '.' + action), handlers.change(action));
    }
    api.patch('/:id/refund', permission('accounts.post'), handlers.change('refund'));
    router.use(sale ? '/sales-returns' : '/purchase-returns', api);
}

module.exports = router;
