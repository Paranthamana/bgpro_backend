const AppError = require('../../shared/errors/app.error');
const { normalizeMobile } = require('../auth/auth.validation');
const { email } = require('../business/signup.validation');
const roles = require('../roles/role.validation');

function invalid() { throw new AppError('INVALID_EMPLOYEE'); }

function fields(body, allowed) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length
        || Object.keys(body).some(key => !allowed.includes(key))) invalid();
}

function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
}

function password(value) {
    if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > 1024
        || [...value].length < 12) throw new AppError('INVALID_NEW_PASSWORD');
    return value;
}

exports.id = id;
exports.profile = (body, create = false) => {
    const allowed = ['fullName', 'mobile', 'email', 'preferredLanguage'];
    if (create) allowed.push('assignedBranchId', 'roleIds', 'password');
    fields(body, allowed);
    const values = {};
    if (create || body.fullName !== undefined) {
        if (typeof body.fullName !== 'string' || !body.fullName.trim() || body.fullName.trim().length > 150) invalid();
        values.full_name = body.fullName.trim();
    }
    if (create || body.mobile !== undefined) values.mobile = normalizeMobile(body.mobile) || invalid();
    if (body.email !== undefined) values.email = body.email === null ? null : email(body);
    if (body.preferredLanguage !== undefined) {
        if (!['en', 'ta'].includes(body.preferredLanguage)) invalid();
        values.preferred_language = body.preferredLanguage;
    }
    if (!create) return values;
    return { values, branchId: id(body.assignedBranchId), password: password(body.password),
        roleIds: roles.roleIds({ roleIds: body.roleIds === undefined ? [] : body.roleIds }) };
};

exports.transfer = body => {
    fields(body, ['assignedBranchId']);
    return id(body.assignedBranchId);
};

exports.reset = body => {
    fields(body, ['newPassword']);
    return password(body.newPassword);
};

exports.status = body => {
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length)) invalid();
};

exports.page = query => {
    const { page = '1', limit = '25' } = query;
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)) || Number(limit) > 100) invalid();
    return { page: Number(page), limit: Number(limit) };
};
