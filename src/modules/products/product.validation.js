const AppError = require('../../shared/errors/app.error');

function invalid() { throw new AppError('INVALID_CATALOGUE_INPUT'); }

function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
}

function text(value, limit) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) invalid();
    return value.trim();
}

// Fractional amounts are strings so JSON parsing cannot round them.
function decimal(value, whole, scale) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^(0|[1-9]\d*)(\.\d+)?$/.test(value)) invalid();
    const [integer, fraction = ''] = value.split('.');
    if (integer.length > whole || fraction.length > scale) invalid();
    return value;
}

const optional = parse => value => value === null ? null : parse(value);
const money = value => decimal(value, 15, 4);
const quantity = value => decimal(value, 13, 6);
const fields = {
    categories: {
        name: ['name', value => text(value, 120)],
        description: ['description', optional(value => text(value, 2000))]
    },
    units: {
        name: ['name', value => text(value, 80)],
        code: ['code', value => {
            const code = text(value, 20);
            if (!/^[a-z][a-z0-9_]*$/i.test(code)) invalid();
            return code.toUpperCase();
        }],
        dimension: ['dimension', value => {
            if (!['COUNT', 'LENGTH', 'AREA', 'WEIGHT'].includes(value)) invalid();
            return value;
        }]
    },
    products: {
        name: ['name', value => text(value, 200)],
        categoryId: ['category_id', id],
        unitId: ['unit_id', id],
        brand: ['brand', optional(value => text(value, 120))],
        thicknessMm: ['thickness_mm', optional(value => {
            const result = quantity(value);
            if (!/[1-9]/.test(result)) invalid();
            return result;
        })],
        purchasePrice: ['purchase_price', optional(money)],
        sellingPrice: ['selling_price', money],
        minimumStock: ['minimum_stock', quantity],
        gstPercent: ['gst_percent', optional(value => {
            const rate = decimal(value, 3, 4);
            if (Number(rate) > 100) invalid();
            return rate;
        })],
        hsnCode: ['hsn_code', optional(value => {
            if (typeof value !== 'string' || !/^\d{1,16}$/.test(value)) invalid();
            return value;
        })],
        barcode: ['barcode', optional(value => text(value, 100))],
        trackInventory: ['track_inventory', value => {
            if (typeof value !== 'boolean') invalid();
            return value;
        }]
    }
};
const required = {
    categories: ['name'], units: ['code', 'name', 'dimension'],
    products: ['name', 'categoryId', 'unitId', 'sellingPrice']
};

exports.id = id;
exports.details = (resource, body, creating) => {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) invalid();
    if (creating && required[resource].some(key => !Object.hasOwn(body, key))) invalid();
    const values = {};
    for (const [key, value] of Object.entries(body)) {
        if (!Object.hasOwn(fields[resource], key)) invalid();
        if (!creating && resource === 'units' && key !== 'name') invalid();
        const [column, parse] = fields[resource][key];
        values[column] = parse(value);
    }
    return values;
};

exports.query = (resource, query) => {
    const { page = '1', limit = '25', status = 'ACTIVE', q, categoryId, barcode } = query;
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v))
        || Number(limit) > 100 || !['ACTIVE','INACTIVE','ALL'].includes(status)) invalid();
    if (resource !== 'products' && (barcode !== undefined || categoryId !== undefined)) invalid();
    return { page: Number(page), limit: Number(limit), status,
        q: q === undefined ? null : text(q, 100),
        barcode: barcode === undefined ? null : text(barcode, 100),
        categoryId: categoryId === undefined ? null : id(categoryId) };
};

exports.empty = body => {
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length)) invalid();
};
