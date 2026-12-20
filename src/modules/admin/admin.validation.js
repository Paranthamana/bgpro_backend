const AppError = require('../../shared/errors/app.error');

function invalid() { throw new AppError('INVALID_ADMIN_REQUEST'); }

function fields(body, allowed) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length
        || Object.keys(body).some(k => !allowed.includes(k))) invalid();
}

function text(value, limit) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) invalid();
    return value.trim();
}

function code(input) {
    const value = text(input, 50);
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(value)) invalid();
    return value.toUpperCase();
}

function integer(value, limit) {
    if (!Number.isInteger(value) || value < 1 || value > limit) invalid();
    return value;
}

exports.id = value => {
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
};

exports.page = query => {
    const { page = '1', limit = '25' } = query;
    if (![page, limit].every(x => typeof x === 'string' && /^[1-9]\d{0,6}$/.test(x))) invalid();
    return { page: Number(page), limit: integer(Number(limit), 100) };
};

exports.credentials = body => {
    fields(body, ['email', 'password']);
    const email = text(body.email, 254).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || typeof body.password !== 'string'
        || !body.password || Buffer.byteLength(body.password) > 1024) invalid();
    return { email, password: body.password };
};

exports.plan = (body, create) => {
    const allowed = ['name', 'price', 'maxUsers', 'maxBranches', 'isActive'];
    fields(body, create ? [...allowed, 'code', 'billingCycle'] : allowed);
    const data = {};
    if (create) {
        data.code = code(body.code);
        if (!['MONTHLY', 'YEARLY'].includes(body.billingCycle)) invalid();
        data.billing_cycle = body.billingCycle;
    }
    if (create || body.name !== undefined) data.name = text(body.name, 100);
    if (create || body.price !== undefined) {
        if (typeof body.price !== 'string' || !/^(0|[1-9]\d{0,14})(\.\d{1,4})?$/.test(body.price)) invalid();
        data.price = body.price;
    }
    for (const [key, column] of [['maxBranches', 'max_branches'], ['maxUsers', 'max_users']]) {
        if (body[key] !== undefined) data[column] = body[key] === null ? null : integer(body[key], 4294967295);
    }
    if (body.isActive !== undefined) {
        if (typeof body.isActive !== 'boolean') invalid();
        data.is_active = body.isActive;
    }
    return data;
};

exports.status = body => {
    fields(body, ['status']);
    if (!['ACTIVE', 'SUSPENDED'].includes(body.status)) invalid();
    return body.status;
};

exports.feature = (key, body) => {
    fields(body, ['enabled']);
    if (typeof body.enabled !== 'boolean') invalid();
    return { code: code(key), enabled: body.enabled };
};

exports.period = (body, trial, key) => {
    fields(body, trial ? ['days'] : ['planCode']);
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) invalid();
    return { key, input: trial ? { days: integer(body.days, 365) } : { planCode: code(body.planCode) } };
};
