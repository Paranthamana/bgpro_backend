const AppError = require('../shared/errors/app.error');

// Process-local fixed window. Bound memory and reject excess work before Argon2.
const attempts = new Map();
const windowMs = 60000;
let resetAt = 0;

module.exports = function limitLogin(req, res, next) {
    const now = Date.now();
    if (now >= resetAt) {
        attempts.clear();
        resetAt = now + windowMs;
    }
    const key = (req.baseUrl.toLowerCase() === '/api/v1/admin' ? 'admin:' : 'business:') + req.ip;
    const count = attempts.get(key) || 0;
    if (count >= 10 || (!count && attempts.size >= 10000)) {
        res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
        throw new AppError('LOGIN_RATE_LIMITED');
    }
    attempts.set(key, count + 1);
    next();
};
