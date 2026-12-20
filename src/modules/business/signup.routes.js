const router = require('express').Router();
const controller = require('./signup.controller');
const limitLogin = require('../../middlewares/login-limit.middleware');

router.post('/request', limitLogin, controller.request);
router.post('/verify', limitLogin, controller.verify);
router.post('/', limitLogin, controller.register);

module.exports = router;
