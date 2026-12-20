const auth = require('../modules/auth/auth.service');
const { bearer } = require('../modules/auth/auth.validation');

module.exports = async function authenticate(req, res, next) {
    res.locals.verifiedIdentity = await auth.authenticate(bearer(req.get('Authorization')));
    next();
};
