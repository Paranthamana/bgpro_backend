const AppError = require('../../shared/errors/app.error');

function invalid() {
    throw new AppError('INVALID_ROLE_REQUEST');
}

function fields(body, allowed) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length
        || Object.keys(body).some(key => !allowed.includes(key))) invalid();
}

function text(value, max) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) invalid();
    return value.trim();
}

function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
}

function unique(values, parse) {
    if (!Array.isArray(values) || values.length > 500) invalid();
    const parsed = values.map(parse);
    if (new Set(parsed).size !== parsed.length) invalid();
    return parsed;
}

function codes(values) {
    return unique(values, value => {
        if (typeof value !== 'string' || value.length > 100 || !/^[a-z_]+\.[a-z_]+$/.test(value)) invalid();
        return value;
    });
}

exports.id = id;
exports.details = (body, create = false) => {
    fields(body, create ? ['code', 'name', 'description', 'permissions'] : ['name', 'description']);
    const data = {};
    if (create || body.name !== undefined) data.name = text(body.name, 100);
    if (body.description !== undefined) {
        data.description = body.description === null ? null : text(body.description, 2000);
    }
    if (create) {
        const code = text(body.code, 50);
        if (!/^[a-z][a-z0-9_]*$/i.test(code)) invalid();
        data.code = code.toUpperCase();
        data.permissions = codes(body.permissions === undefined ? [] : body.permissions);
    }
    return data;
};

exports.permissions = body => {
    fields(body, ['permissions']);
    return codes(body.permissions);
};

exports.roleIds = body => {
    fields(body, ['roleIds']);
    return unique(body.roleIds, id);
};

exports.noFields = body => {
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length)) invalid();
};
