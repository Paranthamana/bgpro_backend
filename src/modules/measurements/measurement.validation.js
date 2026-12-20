const AppError = require('../../shared/errors/app.error');
const { id } = require('../products/product.validation');

function invalid() { throw new AppError('INVALID_MEASUREMENT'); }

// Store input dimensions in millionths of the specified unit.
function scaled(value, allowZero = false) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,12})(\.\d{1,6})?$/.test(value)) invalid();
    const [whole, fraction = ''] = value.split('.');
    const result = BigInt(whole + fraction.padEnd(6, '0'));
    if (!allowZero && !result) invalid();
    return result;
}

module.exports = (kind, body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const frame = kind === 'aluminium' && body.mode !== 'LENGTH';
    const dimensions = kind === 'glass' || frame ? ['width', 'height'] : ['length'];
    const allowed = ['productId', 'unit', 'pieces', 'roundUpTo', 'wastagePercent'];
    if (kind === 'aluminium') {
        if (body.mode !== undefined && !['FRAME', 'LENGTH'].includes(body.mode)) invalid();
        allowed.push('mode');
    }
    const sizes = dimensions.map(key => {
        const minimumKey = 'minimum' + key[0].toUpperCase() + key.slice(1);
        allowed.push(key, minimumKey);
        return { key, value: scaled(body[key]), minimum: scaled(body[minimumKey] === undefined ? 0 : body[minimumKey], true) };
    });
    if (Object.keys(body).some(key => !allowed.includes(key))
        || !['IN', 'FT', 'MM', 'MTR'].includes(body.unit)
        || !Number.isSafeInteger(body.pieces) || body.pieces < 1) invalid();
    const wastage = scaled(body.wastagePercent === undefined ? 0 : body.wastagePercent, true);
    if (wastage > 100000000n) invalid();
    const increment = body.roundUpTo === undefined ? 0n : scaled(body.roundUpTo);
    return { productId: id(body.productId), unit: body.unit, pieces: body.pieces,
        sizes, increment, wastage, frame };
};
