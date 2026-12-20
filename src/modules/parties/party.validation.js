const AppError = require('../../shared/errors/app.error');
const { normalizeMobile } = require('../auth/auth.validation');

function invalid() { throw new AppError('INVALID_PARTY_INPUT'); }

exports.id = value => {
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
};

function text(value, limit) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) invalid();
    return value.trim();
}

function amount(value, signed) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^-?(0|[1-9]\d{0,14})(\.\d{1,4})?$/.test(value)
        || (!signed && value.startsWith('-'))) invalid();
    return value;
}

const fields = {
    name: ['name', 200], contactPerson: ['contact_person', 150], mobile: ['mobile', 30],
    email: ['email', 254], address: ['address', 2000], city: ['city', 100],
    state: ['state', 100], postalCode: ['postal_code', 15], gstin: ['gstin', 15],
    openingBalance: ['opening_balance'], creditLimit: ['credit_limit'], creditDays: ['credit_days']
};

exports.details = (body, creating) => {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length
        || (creating && !Object.hasOwn(body, 'name'))) invalid();
    const values = {};
    for (const [key, input] of Object.entries(body)) {
        if (!Object.hasOwn(fields, key)) invalid();
        const [column, limit] = fields[key];
        if (input === null && !['name', 'openingBalance', 'creditDays'].includes(key)) {
            values[column] = null;
            continue;
        }
        if (key === 'creditDays') {
            if (!Number.isInteger(input) || input < 0 || input > 65535) invalid();
            values[column] = input;
            continue;
        }
        if (!limit) {
            values[column] = amount(input, key === 'openingBalance');
            continue;
        }
        let value = text(input, limit);
        if (key === 'mobile') value = normalizeMobile(value) || invalid();
        if (key === 'email') {
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) invalid();
            value = value.toLowerCase();
        }
        if (key === 'gstin') {
            if (!/^\d{2}[a-z]{5}\d{4}[a-z][1-9a-z]z[a-z0-9]$/i.test(value)) invalid();
            value = value.toUpperCase();
        }
        values[column] = value;
    }
    return values;
};

exports.query = ({ page = '1', limit = '25', status = 'ACTIVE', q }) => {
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v))
        || Number(limit) > 100 || !['ACTIVE', 'INACTIVE', 'ALL'].includes(status)) invalid();
    return { page: Number(page), limit: Number(limit), status, q: q === undefined ? null : text(q, 100) };
};

exports.empty = body => {
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length)) invalid();
};
