const AppError = require('../../shared/errors/app.error');

const scale = 1000000n;
// Exact micrometres per unit. Square the conversion ratio only for area.
const lengths = { IN: 25400n, FT: 304800n, RFT: 304800n, MM: 1000n, MTR: 1000000n };
const areas = { SQFT: lengths.FT, SQM: lengths.MTR };

function fixed(value, digits = 6) {
    const str = value.toString().padStart(digits + 1, '0');
    return str.slice(0, -digits) + '.' + str.slice(-digits);
}

function round(n, d) {
    return (2n * n + d) / (2n * d);
}

module.exports = (kind, input, product) => {
    const area = kind === 'glass';
    const units = area ? areas : lengths;
    if (product.dimension !== (area ? 'AREA' : 'LENGTH') || !Object.hasOwn(units, product.unitCode)) {
        throw new AppError('INVALID_MEASUREMENT_UNIT');
    }
    const { sizes, unit, pieces, increment, wastage, frame } = input;
    const dimensions = {};
    const adjusted = sizes.map(({ key, value, minimum }) => {
        const base = value < minimum ? minimum : value;
        const charged = increment ? ((base + increment - 1n) / increment) * increment : base;
        dimensions[key] = { actual: fixed(value), minimum: fixed(minimum), chargeable: fixed(charged) };
        return charged;
    });
    const factor = lengths[unit];
    const divisor = units[product.unitCode] * scale;
    const measure = ([a, b]) => area ? a * b : frame ? 2n * (a + b) : a;
    const multiplier = BigInt(pieces) * (area ? factor * factor : factor);
    const denominator = area ? divisor * divisor : divisor;
    const actual = measure(sizes.map(size => size.value)) * multiplier;
    const numerator = measure(adjusted) * multiplier * (100n * scale + wastage);
    const totalDivisor = denominator * 100n * scale;
    const quantity = round(numerator * scale, totalDivisor);
    // MySQL DECIMAL(19,4) is a string. Price the exact quantity before display rounding.
    const [whole, fraction = ''] = product.sellingPrice.split('.');
    const rate = BigInt(whole + fraction.padEnd(4, '0'));
    const amount = round(numerator * rate, totalDivisor);
    if (!quantity || quantity >= 10n ** 19n || amount >= 10n ** 19n) {
        throw new AppError('MEASUREMENT_OUT_OF_RANGE');
    }
    return {
        preview: true, productId: product.id, productCode: product.productCode,
        mode: area ? 'AREA' : frame ? 'FRAME' : 'LENGTH', inputUnit: unit, pieces, dimensions,
        roundUpTo: increment ? fixed(increment) : null, wastagePercent: fixed(wastage),
        billingUnit: product.unitCode, actualQuantity: fixed(round(actual * scale, denominator)),
        chargeableQuantity: fixed(quantity), sellingPrice: product.sellingPrice, amount: fixed(amount, 4)
    };
};
