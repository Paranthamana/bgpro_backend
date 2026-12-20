const AppError = require('../../shared/errors/app.error');
const invalid = () => { throw new AppError('INVALID_RETURN'); };

function object(data, keys) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some(key => !keys.includes(key))) invalid();
}

function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
}

exports.id = id;
exports.create = (body, sale) => {
    object(body, ['sourceId', 'requestId', 'reason', 'items']);
    const { requestId, reason, items } = body;
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(requestId)
        || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500
        || !Array.isArray(items) || !items.length || items.length > 200) invalid();
    const seen = new Set();
    return { sourceId: id(body.sourceId), requestId, reason: reason.trim(), items: items.map(row => {
        object(row, sale ? ['line', 'quantity', 'damaged'] : ['line', 'quantity']);
        const { line, damaged = false } = row;
        const value = Number.isSafeInteger(row.quantity) ? String(row.quantity) : row.quantity;
        if (!Number.isInteger(line) || line < 1 || line > 200 || seen.has(line)
            || typeof damaged !== 'boolean' || typeof value !== 'string'
            || !/^(0|[1-9]\d{0,12})(\.\d{1,6})?$/.test(value) || !/[1-9]/.test(value)) invalid();
        seen.add(line);
        const [whole, fraction = ''] = value.split('.');
        return { line, quantity: whole + '.' + fraction.padEnd(6, '0'), damaged };
    }) };
};

exports.action = (action, body = {}) => {
    object(body, action === 'refund' ? ['method'] : []);
    if (action === 'refund' && !['CASH', 'UPI', 'CARD'].includes(body.method)) invalid();
    return body.method;
};

exports.query = ({ page = '1', limit = '25', status, sourceId }) => {
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v))
        || Number(limit) > 100 || (status !== undefined && !['PENDING','APPROVED','CANCELLED'].includes(status))) invalid();
    return { page: Number(page), limit: Number(limit), status, sourceId: sourceId === undefined ? null : id(sourceId) };
};
