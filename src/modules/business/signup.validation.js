const AppError = require('../../shared/errors/app.error');
const auth = require('../auth/auth.validation');

function text(value, limit) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
        throw new AppError('INVALID_SIGNUP');
    }
    return value.trim();
}

exports.email = body => {
    const email = text(body?.email, 254).toLowerCase();
    if (!/^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) || email.includes('..')) {
        throw new AppError('INVALID_EMAIL_REQUEST');
    }
    return email;
};

exports.registration = body => {
    const email = exports.email(body);
    const { signupToken, password, businessTypeCode, gstEnabled = false } = body;
    if (typeof signupToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(signupToken)) {
        throw new AppError('INVALID_SIGNUP_TOKEN');
    }
    if (typeof password !== 'string' || !password.trim() || Buffer.byteLength(password) > 1024
        || [...password].length < 12) throw new AppError('INVALID_NEW_PASSWORD');
    const mobile = auth.normalizeMobile(body.mobile);
    if (!mobile || typeof gstEnabled !== 'boolean' || (!gstEnabled && body.gstin)) {
        throw new AppError('INVALID_SIGNUP');
    }
    const gstin = gstEnabled ? text(body.gstin, 15).toUpperCase() : null;
    if (gstEnabled && !/^[0-9A-Z]{15}$/.test(gstin)) throw new AppError('INVALID_SIGNUP');
    return {
        email, password, signupToken, mobile, gstEnabled, gstin,
        businessTypeCode: text(businessTypeCode, 50),
        fullName: text(body.fullName, 150),
        businessName: text(body.businessName, 200),
        branchName: text(body.branchName ?? 'Main Branch', 150)
    };
};
