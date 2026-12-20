const router = require('express').Router();
const authenticate = require('../../middlewares/auth.middleware');
const tenant = require('../../middlewares/tenant.middleware');
const branch = require('../../middlewares/branch.middleware');
const subscription = require('../../middlewares/subscription.middleware');
const feature = require('../../middlewares/feature.middleware');
const grant = require('../../middlewares/permission.middleware');
const controller = require('./account.controller');

router.use(authenticate, tenant, branch, subscription, feature('ACCOUNTS'), grant('accounts.view'),
    (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
    });
router.get('/journal', grant('reports.view_profit'), controller.read('journal'));
router.get('/balances', controller.read('balances'));
router.get('/cost-gaps', grant('reports.view_profit'), controller.read('gaps'));
router.get('/profit-loss', grant('reports.view_profit'), controller.read('profit'));
router.get('/customers/:id/ledger', grant('customers.view'), controller.party(true));
router.get('/suppliers/:id/ledger', grant('suppliers.view'), controller.party(false));
router.get('/vouchers', grant('expenses.view'), controller.read('list'));
router.post('/vouchers', controller.add);
router.patch('/vouchers/:id/approve', grant('expenses.approve'), controller.decide('approve'));
router.patch('/vouchers/:id/cancel', grant('expenses.cancel'), controller.decide('cancel'));
router.patch('/vouchers/:id/reverse', grant('accounts.reverse'), controller.decide('reverse'));
router.get('/cash', controller.read('drawer'));
router.get('/cash/closings', controller.read('closeList'));
router.post('/cash/close', grant('accounts.post'), controller.close);
router.patch('/cash/closings/:id/reopen', grant('accounts.reverse'), controller.reopen);
module.exports = router;
