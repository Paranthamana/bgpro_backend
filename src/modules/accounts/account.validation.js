const AppError = require('../../shared/errors/app.error');
const invalid = () => { throw new AppError('INVALID_ACCOUNT_INPUT'); };
const methods = ['CASH', 'BANK', 'UPI', 'CARD'];

function object(data, keys) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some(key => !keys.includes(key))) invalid();
}
function text(value, max) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) invalid();
    return value.trim();
}
function requestId(value) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value)) invalid();
    return value;
}
function amount(value, allowZero = false) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,14})(\.\d{1,4})?$/.test(value)
        || (!allowZero && !/[1-9]/.test(value))) invalid();
    const [whole, fraction = ''] = value.split('.');
    return whole + '.' + fraction.padEnd(4, '0');
}
function date(value) {
    if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)
        || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) invalid();
    return value;
}
exports.id = value => {
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value) || BigInt(value) > 18446744073709551615n) invalid();
    return value;
};
exports.voucher = body => {
    object(body, ['requestId', 'kind', 'amount', 'method', 'destination', 'memo', 'category']);
    const { kind, method, destination } = body;
    if (!['INCOME', 'EXPENSE', 'OPENING', 'TRANSFER'].includes(kind) || !methods.includes(method)) invalid();
    if (kind === 'TRANSFER' ? (!methods.includes(destination) || destination === method) : destination !== undefined) invalid();
    return { kind, method, destination: destination || null, requestId: requestId(body.requestId),
        category: text(body.category, 100), memo: text(body.memo, 500), amount: amount(body.amount) };
};
exports.close = body => {
    object(body, ['requestId','counted']);
    return { requestId: requestId(body.requestId), counted: amount(body.counted, true) };
};
exports.reason = body => {
    object(body, ['reason']);
    return text(body.reason, 500);
};
exports.query = ({ page = '1', limit = '25', from, to, account, kind, status }) => {
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)) || Number(limit) > 100
        || (account !== undefined && (typeof account !== 'string' || !/^[A-Z_]{1,32}$/.test(account)))
        || (kind !== undefined && !['INCOME','EXPENSE','TRANSFER','OPENING'].includes(kind))
        || (status !== undefined && !['POSTED','PENDING','CANCELLED','REVERSED'].includes(status))) invalid();
    if (from !== undefined) date(from);
    if (to !== undefined) date(to);
    if (from && to && from > to) invalid();
    return { page: Number(page), limit: Number(limit), from, to, account, kind, status };
};
