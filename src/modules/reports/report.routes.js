const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const branch = require('../../middlewares/branch.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const grant = require('../../middlewares/permission.middleware');
const { read } = require('./report.controller');

router.use(authenticate, tenant, branch, subscription, feature('REPORTS'), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
const sales = [feature('BILLING'), grant('billing.view')];
const purchases = [feature('PURCHASE'), grant('purchases.view'), grant('products.view_purchase_price')];
const accounts = [feature('ACCOUNTS'), grant('accounts.view')];
const stock = [feature('INVENTORY'), grant('inventory.view')];
router.get('/sales', ...sales, read('sales'));
router.use(grant('reports.view'));
router.get('/employees', ...sales, grant('employees.view'), read('employees'));
router.get('/purchases', ...purchases, read('purchases'));
router.get('/dashboard', feature('DASHBOARD'), grant('dashboard.view'), ...sales, ...purchases, read('dashboard'));
router.get('/profit-loss', ...accounts, grant('reports.view_profit'), read('profit-loss'));
router.get('/gst', ...accounts, ...sales, ...purchases, read('gst'));
router.get('/stock', ...stock, read('stock'));
router.get('/low-stock', ...stock, read('low-stock'));
router.get('/customer-outstanding', ...accounts, feature('CUSTOMERS'), grant('customers.view'), read('customer-outstanding'));
router.get('/supplier-outstanding', ...accounts, feature('SUPPLIERS'), grant('suppliers.view'), read('supplier-outstanding'));
module.exports = router;
