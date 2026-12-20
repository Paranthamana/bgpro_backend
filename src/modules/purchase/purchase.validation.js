const AppError = require('../../shared/errors/app.error');
const invoice = require('../billing/invoice.validation');

function invalid() { throw new AppError('INVALID_PURCHASE'); }

function keys(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some(key => !allowed.includes(key))) invalid();
}

function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
}

function date(value) {
    if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)
        || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) invalid();
    return value;
}

function decimal(value, digits = 4) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,14})(\.\d{1,6})?$/.test(value)) invalid();
    const [whole, fraction = ''] = value.split('.');
    if (whole.length > 19 - digits || fraction.length > digits) invalid();
    return BigInt(whole + fraction.padEnd(digits, '0'));
}

function version(value) {
    if (!Number.isSafeInteger(value) || value < 1 || value >= 4294967295) invalid();
    return value;
}

exports.id = id;
exports.decimal = decimal;
function paymentMethod(method, paid) {
    if (paid && !['CASH', 'BANK', 'UPI', 'CARD'].includes(method)) invalid();
    if (!paid && method !== undefined) invalid();
    return method || null;
}
exports.draft = (body, editing = false) => {
    const allowed = ['supplierId', 'invoiceNumber', 'invoiceDate', 'taxMode', 'items', 'additionalCharges', 'paidAmount', 'paymentMethod', 'details'];
    if (editing) allowed.push('version');
    keys(body, allowed);
    const { invoiceNumber, taxMode, items } = body;
    const paid = decimal(body.paidAmount === undefined ? 0 : body.paidAmount);
    if (typeof invoiceNumber !== 'string' || !invoiceNumber.trim() || invoiceNumber.trim().length > 100
        || !['INCLUSIVE', 'EXCLUSIVE', 'NON_GST'].includes(taxMode)
        || !Array.isArray(items) || !items.length || items.length > 200) invalid();
    return {
        version: editing ? version(body.version) : undefined,
        details: body.details === undefined ? null : invoice.details(body.details, true),
        supplierId: id(body.supplierId), invoiceNumber: invoiceNumber.trim(), invoiceDate: date(body.invoiceDate),
        taxMode, charges: decimal(body.additionalCharges === undefined ? 0 : body.additionalCharges),
        paid, paymentMethod: paymentMethod(body.paymentMethod, paid),
        items: items.map(item => {
            keys(item, ['productId', 'quantity', 'unitPrice', 'discount', 'gstPercent', 'hsnCode', 'description']);
            if (item.hsnCode !== undefined && (typeof item.hsnCode !== 'string' || !/^\d{1,16}$/.test(item.hsnCode))) invalid();
            if (item.description !== undefined && (typeof item.description !== 'string' || !item.description.trim()
                || item.description.trim().length > 200)) invalid();
            if (!body.details && (item.hsnCode !== undefined || item.description !== undefined)) invalid();
            const quantity = decimal(item.quantity, 6);
            const rate = decimal(item.gstPercent === undefined && taxMode === 'NON_GST' ? 0 : item.gstPercent);
            if (!quantity || rate > 1000000n || (taxMode === 'NON_GST' && rate)) invalid();
            return { productId: id(item.productId), quantity, rate, price: decimal(item.unitPrice),
                hsnCode: item.hsnCode, description: item.description?.trim(),
                discount: decimal(item.discount === undefined ? 0 : item.discount) };
        })
    };
};

exports.action = (body, payment) => {
    keys(body, payment ? ['version', 'paidAmount', 'paymentMethod'] : ['version']);
    return { version: version(body.version), paid: payment ? decimal(body.paidAmount) : undefined,
        paymentMethod: paymentMethod(body.paymentMethod, payment) };
};

exports.query = ({ page = '1', limit = '25', status, paymentStatus, supplierId, from, to, q }) => {
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)) || Number(limit) > 100
        || (status !== undefined && !['DRAFT', 'RECEIVED', 'CANCELLED'].includes(status))
        || (paymentStatus !== undefined && !['PAID', 'PARTIAL', 'UNPAID', 'RETURNED'].includes(paymentStatus))
        || (q !== undefined && (typeof q !== 'string' || !q.trim() || q.length > 100))) invalid();
    if (from !== undefined) date(from);
    if (to !== undefined) date(to);
    if (from && to && from > to) invalid();
    return { page: Number(page), limit: Number(limit), status, paymentStatus,
        supplierId: supplierId === undefined ? undefined : id(supplierId), from, to, q: q?.trim() };
};
