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
function photo(value) {
    if (typeof value !== 'string' || value.length > 131072 || value.length < 32
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) invalid();
    const bytes = Buffer.from(value, 'base64');
    if (bytes.toString('base64') !== value || bytes.readUInt16BE(0) !== 0xffd8
        || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) invalid();
    // Accept only bounded JPEG frames. Never serve uploaded HTML or SVG.
    for (let i = 2; i + 9 < bytes.length;) {
        if (bytes[i] !== 0xff) invalid();
        const marker = bytes[i + 1];
        const len = bytes.readUInt16BE(i + 2);
        if (len < 2 || i + 2 + len > bytes.length || marker === 0xda) invalid();
        if (marker === 0xc0 || marker === 0xc2) {
            const h = bytes.readUInt16BE(i + 5), w = bytes.readUInt16BE(i + 7);
            if (len < 11 || !w || !h || w > 512 || h > 512) invalid();
            return value;
        }
        i += 2 + len;
    }
    invalid();
}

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
        photoBase64: ['photo_base64', optional(photo)],
        variant: ['variant_label', optional(v => text(v, 60))],
        size: ['size_label', optional(v => text(v, 60))],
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
        if (resource === 'products' && creating && key === 'variants') {
            if (!Array.isArray(value) || value.length > 24
                || (value.length && !body.variant && !body.size)) invalid();
            values.variants = value.map(row => {
                if (!row || !Object.hasOwn(row, 'sellingPrice') || (!row.variant && !row.size)
                    || Object.keys(row).some(k => !['variant', 'size', 'sellingPrice', 'purchasePrice', 'barcode', 'minimumStock'].includes(k))) invalid();
                return exports.details('products', row, false);
            });
            continue;
        }
        if (!Object.hasOwn(fields[resource], key)) invalid();
        if (!creating && resource === 'units' && key !== 'name') invalid();
        const [column, parse] = fields[resource][key];
        values[column] = parse(value);
    }
    return values;
};

exports.query = (resource, query) => {
    const { page = '1', limit = '25', status = 'ACTIVE', q, categoryId, barcode, matchName, nameContains } = query;
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v))
        || Number(limit) > 100 || !['ACTIVE','INACTIVE','ALL'].includes(status)) invalid();
    if (resource !== 'products' && (barcode !== undefined || categoryId !== undefined || matchName !== undefined || nameContains !== undefined)) invalid();
    return { page: Number(page), limit: Number(limit), status, photos: query.photos === '1',
        q: q === undefined ? null : text(q, 100),
        nameContains: nameContains === undefined ? null : text(nameContains, 200),
        matchName: matchName === undefined ? null : text(matchName, 200),
        barcode: barcode === undefined ? null : text(barcode, 100),
        categoryId: categoryId === undefined ? null : id(categoryId) };
};

exports.previewCount = (count = '1') => {
    if (typeof count !== 'string' || !/^([1-9]|1\d|2[0-5])$/.test(count)) invalid();
    return Number(count);
};

exports.empty = body => {
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).length)) invalid();
};
