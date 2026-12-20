const AppError = require('../../shared/errors/app.error');
const { normalizeMobile } = require('../auth/auth.validation');

function invalid() {
    throw new AppError('INVALID_BRANCH');
}

exports.id = value => {
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
};

const fields = {
    branchCode: ['branch_code', 30], branchName: ['branch_name', 150],
    mobile: ['mobile', 30], address: ['address', 2000], city: ['city', 100],
    state: ['state', 100], postalCode: ['postal_code', 15], gstin: ['gstin', 15]
};

exports.details = (body, creating = false) => {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) invalid();
    const values = {};
    for (const [key, input] of Object.entries(body)) {
        if (!creating && key === 'isMainBranch' && input === true) continue;
        if (!Object.hasOwn(fields, key)) invalid();
        const [column, limit] = fields[key];
        if (input === null && key !== 'branchName' && key !== 'branchCode') {
            values[column] = null;
            continue;
        }
        if (typeof input !== 'string' || !input.trim() || input.trim().length > limit) invalid();
        let value = input.trim();
        if (key === 'branchCode') {
            if (!/^[a-z0-9][a-z0-9_-]*$/i.test(value)) invalid();
            value = value.toUpperCase();
        }
        if (key === 'mobile') value = normalizeMobile(value) || invalid();
        if (key === 'gstin') {
            if (!/^[a-z0-9]{15}$/i.test(value)) invalid();
            value = value.toUpperCase();
        }
        values[column] = value;
    }
    if (creating && (!values.branch_code || !values.branch_name)) invalid();
    return { values, promote: body.isMainBranch === true };
};
