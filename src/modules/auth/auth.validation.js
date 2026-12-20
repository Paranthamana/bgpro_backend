const AppError = require('../../shared/errors/app.error');

exports.normalizeMobile = value => {
    if (typeof value !== 'string') return null;
    const digits = value.trim().replace(/[ ()-]/g, '');
    const mobile = /^[6-9]\d{9}$/.test(digits) ? '+91' + digits : digits;
    return /^\+[1-9]\d{7,14}$/.test(mobile) ? mobile : null;
};

exports.credentials = body => {
    const password = body?.password;
    if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 1024) {
        throw new AppError('INVALID_LOGIN_REQUEST');
    }
    if (typeof body.email === 'string' && body.mobile === undefined) {
        const email = body.email.trim().toLowerCase();
        if (email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
            return { identifier: { email }, password };
        }
    }
    if (typeof body.mobile === 'string' && body.email === undefined) {
        const mobile = exports.normalizeMobile(body.mobile);
        if (mobile) return { identifier: { mobile }, password };
    }
    throw new AppError('INVALID_LOGIN_REQUEST');
};

exports.bearer = header => {
    if (!header) throw new AppError('AUTHENTICATION_REQUIRED');
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header);
    if (!match) throw new AppError('INVALID_SESSION');
    return match[1];
};
