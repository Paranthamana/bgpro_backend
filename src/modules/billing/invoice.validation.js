const AppError = require('../../shared/errors/app.error');

const invalid = () => { throw new AppError('INVALID_INVOICE'); };
function object(data, allowed) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some(key => !allowed.includes(key))) invalid();
}

function text(value, limit) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) invalid();
    return value.trim();
}

function fields(data, schema) {
    object(data, Object.keys(schema));
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, text(value, schema[key])]));
}

function code(value) {
    if (typeof value !== 'string' || !/^(?!00)\d{2}$/.test(value)) invalid();
    return value;
}

function date(value) {
    if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) invalid();
    return value;
}

function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
}

exports.id = id;
exports.object = object;
exports.date = date;
exports.requestId = value => {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) invalid();
    return value;
};

function amount(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,14})(\.\d{1,4})?$/.test(value)) invalid();
    const [whole, fraction = ''] = value.split('.');
    return whole + '.' + fraction.padEnd(4, '0');
}
exports.amount = amount;
exports.profile = body => {
    const data = fields(body, { name: 200, address: 2000, mobile: 32, alternateMobile: 32,
        state: 100, stateCode: 2, declaration: 2000, signatory: 150 });
    if (!data.name) invalid();
    if (data.stateCode) code(data.stateCode);
    return data;
};

exports.details = (data, purchase = false) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) invalid();
    const { shipTo, roundToRupee = true, ...rest } = data;
    if (typeof roundToRupee !== 'boolean') invalid();
    const result = fields(rest, {
        placeOfSupply: 100, supplyStateCode: 2, vehicleNumber: 40, supplyTime: 8,
        supplyDate: 10, paymentTerms: 200, deliveryTerms: 200, deliveryNote: 100, deliveryDate: 10,
        referenceNumber: 100, referenceDate: 10, orderNumber: 100, orderDate: 10,
        dispatchNumber: 100, dispatchedThrough: 150, destination: 150, transportReference: 100,
        ...(purchase && { irn: 64, acknowledgementNumber: 30, acknowledgementDate: 10,
            supplierStateCode: 2, signedQr: 8192 })
    });
    if (!result.placeOfSupply) invalid();
    result.roundToRupee = roundToRupee;
    code(result.supplyStateCode);
    if (result.supplierStateCode) code(result.supplierStateCode);
    for (const key of Object.keys(result)) if (key.endsWith('Date')) date(result[key]);
    if (result.supplyTime && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(result.supplyTime)) invalid();
    if (result.irn && !/^[a-f0-9]{64}$/i.test(result.irn)) invalid();
    if (result.acknowledgementNumber && !/^\d+$/.test(result.acknowledgementNumber)) invalid();
    if (shipTo !== undefined) {
        result.shipTo = fields(shipTo, { name: 200, address: 2000, city: 100, state: 100,
            stateCode: 2, postalCode: 15, gstin: 15 });
        if (!result.shipTo.name || !result.shipTo.address) invalid();
        if (result.shipTo.stateCode) code(result.shipTo.stateCode);
        if (result.shipTo.gstin && !/^[0-9A-Z]{15}$/.test(result.shipTo.gstin)) invalid();
    }
    return result;
};

exports.sale = body => {
    object(body, ['invoiceNumber', 'invoiceDate', 'customerId', 'taxMode', 'details', 'items']);
    if (!['EXCLUSIVE', 'INCLUSIVE', 'NON_GST'].includes(body.taxMode)
        || !Array.isArray(body.items) || !body.items.length || body.items.length > 200) invalid();
    const items = body.items.map(line => {
        object(line, ['productId', 'quantity', 'discount']);
        const qty = Number.isSafeInteger(line.quantity) ? String(line.quantity) : line.quantity;
        if (typeof qty !== 'string' || !/^(0|[1-9]\d{0,12})(\.\d{1,6})?$/.test(qty) || !/[1-9]/.test(qty)) invalid();
        return { productId: id(line.productId), quantity: qty,
            discount: amount(line.discount === undefined ? 0 : line.discount) };
    });
    return { invoiceNumber: body.invoiceNumber === undefined ? null : text(body.invoiceNumber, 100), invoiceDate: date(body.invoiceDate),
        customerId: id(body.customerId), taxMode: body.taxMode, details: exports.details(body.details), items };
};
