const AppError = require('../../shared/errors/app.error');
const invalid = () => { throw new AppError('INVALID_INVENTORY'); };

function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) invalid();
    return value;
}

const kinds = ['OPENING', 'INCREASE', 'DECREASE', 'DAMAGE', 'TRANSFER_OUT', 'TRANSFER_IN', 'PURCHASE', 'SALE', 'SALE_RETURN', 'PURCHASE_RETURN'];

exports.query = ({ page = '1', limit = '25', productId, kind, q, targetBranchId }) => {
    if (![page, limit].every(v => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)) || Number(limit) > 100
        || (kind !== undefined && !kinds.includes(kind))
        || (q !== undefined && (typeof q !== 'string' || !q.trim() || q.length > 100))) invalid();
    return { page: Number(page), limit: Number(limit), kind, q: q?.trim(),
        targetBranchId: targetBranchId === undefined ? undefined : id(targetBranchId),
        productId: productId === undefined ? undefined : id(productId) };
};

exports.entry = (body, action) => {
    const allowed = ['productId', 'quantity', 'requestId', 'reason'];
    if (action === 'TRANSFER_OUT') allowed.push('destinationBranchId');
    if (action === 'ADJUST') allowed.push('direction');
    if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).some(key => !allowed.includes(key))) invalid();
    const { requestId, reason, direction } = body;
    const value = Number.isSafeInteger(body.quantity) ? String(body.quantity) : body.quantity;
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,12})(\.\d{1,6})?$/.test(value) || !/[1-9]/.test(value)
        || typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId)
        || (action === 'ADJUST' && !['INCREASE', 'DECREASE'].includes(direction))
        || (['ADJUST', 'DAMAGE'].includes(action) && reason === undefined)
        || (reason !== undefined && (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500))) invalid();
    return { productId: id(body.productId), quantity: value, requestId, reason: reason?.trim() || null,
        kind: action === 'ADJUST' ? direction : action,
        destination: action === 'TRANSFER_OUT' ? id(body.destinationBranchId) : null };
};
