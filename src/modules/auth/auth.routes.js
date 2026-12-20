const router = require('express').Router();
const controller = require('./auth.controller');
const email = require('./email.controller');
const authenticate = require('../../middlewares/auth.middleware');
const requireTenant = require('../../middlewares/tenant.middleware');
const limitLogin = require('../../middlewares/login-limit.middleware');

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
router.use('/signup', require('../business/signup.routes'));
router.post('/login', limitLogin, controller.login);
router.post('/otp/request', limitLogin, email.request('LOGIN'));
router.post('/otp/verify', limitLogin, email.verify('LOGIN'));
router.post('/forgot-password', limitLogin, email.request('RESET'));
router.post('/reset-password', limitLogin, email.verify('RESET'));
router.get('/me', authenticate, requireTenant, controller.me);
// A suspended business must still allow its users to end their sessions.
router.post('/logout', authenticate, controller.logout);

module.exports = router;
