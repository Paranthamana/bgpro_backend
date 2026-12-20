const auth = require('../modules/admin/admin-auth.service');

module.exports = async (req, res, next) => {
    res.locals.superAdmin = await auth.authenticate(req.get('Authorization'));
    next();
};
