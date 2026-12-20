const express = require('express');
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const permission = require('../../middlewares/permission.middleware');
const controller = require('./party.controller');

const router = express.Router();
// Only these fixed server-side names can reach the party repository.
for (const [resource, label] of [['customers', 'Customer'], ['suppliers', 'Supplier']]) {
    const routes = express.Router();
    const handlers = controller(resource, label);
    routes.use(authenticate, tenant, subscription, feature(resource.toUpperCase()), (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
    routes.get('/', permission(resource + '.view'), handlers.list);
    routes.get('/:id', permission(resource + '.view'), handlers.get);
    routes.post('/', permission(resource + '.create'), handlers.create);
    routes.patch('/:id', permission(resource + '.update'), handlers.update);
    routes.patch('/:id/activate', permission(resource + '.deactivate'), handlers.status(true));
    routes.patch('/:id/deactivate', permission(resource + '.deactivate'), handlers.status(false));
    router.use('/' + resource, routes);
}

module.exports = router;
