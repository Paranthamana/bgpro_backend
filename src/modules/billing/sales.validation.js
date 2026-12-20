const AppError = require('../../shared/errors/app.error');
const invoice = require('./invoice.validation');
const { amount, requestId, object, date } = invoice;

function invalid() { throw new AppError('INVALID_PAYMENT'); }

function payments(value, allowCredit) {
    if (!Array.isArray(value) || !value.length || value.length > 4) invalid();
    const used = new Set();
    return value.map(line => {
        object(line, ['method', 'amount']);
        if (!['CASH', 'UPI', 'CARD', allowCredit ? 'CREDIT' : 'BANK'].includes(line.method)
            || used.has(line.method)) invalid();
        used.add(line.method);
        const sum = amount(line.amount);
        if (sum === '0.0000') invalid();
        return { method: line.method, amount: sum };
    });
}

exports.checkout = (body, held = false) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const { requestId: key, payments: lines, ...cart } = body;
    if (held) object(cart, []);
    return { requestId: requestId(key), payments: payments(lines, true),
        ...(held ? {} : { cart: invoice.sale(cart) }) };
};

exports.hold = body => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const { requestId: key, ...cart } = body;
    return { requestId: requestId(key), cart: invoice.sale(cart) };
};

exports.collection = body => {
    object(body, ['requestId', 'payments']);
    return { requestId: requestId(body.requestId), payments: payments(body.payments, false) };
};

exports.query = ({ page = '1', limit = '25', customerId, paymentStatus, from, to, q }) => {
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v))
        || Number(limit) > 100 || (paymentStatus !== undefined
            && !['UNRECORDED', 'UNPAID', 'PARTIAL', 'PAID', 'RETURNED'].includes(paymentStatus))
        || (q !== undefined && (typeof q !== 'string' || !q.trim() || q.length > 100))) {
        throw new AppError('INVALID_INVOICE');
    }
    if (from !== undefined) date(from);
    if (to !== undefined) date(to);
    if (from && to && from > to) throw new AppError('INVALID_INVOICE');
    return { page: Number(page), limit: Number(limit), paymentStatus, from, to,
        customerId: customerId === undefined ? null : invoice.id(customerId), q: q?.trim() };
};
