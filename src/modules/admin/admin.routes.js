const router = require('express').Router();
const controller = require('./admin.controller');
const authenticate = require('../../middlewares/super-admin.middleware');
const limitLogin = require('../../middlewares/login-limit.middleware');

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
router.post('/auth/login', limitLogin, controller.login);
router.use(authenticate);
router.get('/auth/me', controller.me);
router.post('/auth/logout', controller.logout);
router.get('/dashboard', controller.dashboard);
router.get('/businesses', controller.list('businesses'));
router.get('/businesses/:id', controller.business);
router.patch('/businesses/:id/status', controller.status);
router.put('/businesses/:id/features/:code', controller.feature);
router.post('/businesses/:id/trial/extend', controller.period(true));
router.post('/businesses/:id/subscriptions', controller.period(false));
router.get('/plans', controller.list('plans'));
router.post('/plans', controller.plan);
router.patch('/plans/:id', controller.plan);
router.get('/audit-logs', controller.list('logs'));
module.exports = router;
