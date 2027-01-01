const audit = require('../audit/audit.repository');
const repo = require('./inventory.repository');
const journal = require('../accounts/account.journal');
const branches = require('../branches/branch.repository');
const AppError = require('../../shared/errors/app.error');

function units(value) {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(6, '0'));
}

function fixed(value) {
    const digits = (value < 0n ? -value : value).toString().padStart(7, '0');
    return (value < 0n ? '-' : '') + digits.slice(0, -6) + '.' + digits.slice(-6);
}

function balance(current, change) {
    const next = current + change;
    if (next < 0n) throw new AppError('INSUFFICIENT_STOCK');
    if (next >= 10n ** 19n) throw new AppError('STOCK_OVERFLOW');
    return next;
}

exports.destinations = async context => ({
    branchId: context.branchId, items: await repo.destinations(context)
});

exports.list = async (context, filters, mode) => {
    const { page, limit } = filters;
    if (filters.targetBranchId && filters.targetBranchId !== context.branchId) {
        if (!context.isOwner || !context.permissions.includes('branches.view')
            || !context.features.includes('MULTI_BRANCH')) throw new AppError('BRANCH_ACCESS_DENIED');
        const target = await branches.get(context, filters.targetBranchId);
        if (!target) throw new AppError('BRANCH_NOT_FOUND');
        context = { ...context, branchId: target.id };
    }
    const history = mode === 'history';
    const rows = await (history ? repo.history(context, filters) : repo.stock(context, filters, mode === 'low'));
    const items = rows.slice(0, limit);
    if (!history) for (const row of items) {
        row.active = Boolean(row.active);
        row.lowStock = Boolean(row.lowStock);
    }
    return { branchId: context.branchId, page, limit, hasMore: rows.length > limit, items };
};

exports.record = (context, input) => repo.write(context, async trx => {
    const { productId, kind, reason, destination, requestId } = input;
    const reference = 'manual:' + requestId;
    const quantity = units(input.quantity);
    const delta = ['DECREASE', 'DAMAGE', 'TRANSFER_OUT'].includes(kind) ? -quantity : quantity;
    const previous = await repo.replay(trx, context, reference);
    if (previous) {
        if (previous.kind !== kind || previous.productId !== productId || previous.reason !== reason
            || previous.otherBranchId !== destination || previous.quantityChange !== fixed(delta)) {
            throw new AppError('STOCK_REQUEST_CONFLICT');
        }
        return previous;
    }
    if (destination && (context.branchId === destination || !await repo.destination(trx, context, destination))) {
        throw new AppError('INVALID_STOCK_BRANCH');
    }
    const product = await repo.product(trx, context, productId);
    if (!product || (product.dimension === 'COUNT' && quantity % 1000000n)) {
        throw new AppError('INVALID_INVENTORY');
    }
    async function post(branchId, type, change, ref, other) {
        const current = await repo.latest(trx, context, branchId, [productId]);
        if (type === 'OPENING' && current.has(productId)) throw new AppError('STOCK_ALREADY_STARTED');
        const next = balance(units(current.get(productId) || '0'), change);
        await repo.append(trx, context, branchId, { product_id: productId, unit_id: product.unitId,
            kind: type, reason, reference_code: ref, quantity_change: fixed(change),
            balance_after: fixed(next), other_branch_id: other });
        const movement = (await trx.raw('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id'))[0][0];
        await audit.record(trx, { ...context, branchId }, 'STOCK_' + type, 'MOVEMENT', movement.id,
            { productId, quantity: fixed(change) });
    }
    await post(context.branchId, kind, delta, reference, destination);
    if (destination) await post(destination, 'TRANSFER_IN', quantity,
        'incoming:' + context.branchId + ':' + requestId, context.branchId);
    await journal.movement(trx, context, product, input, quantity);
    return repo.replay(trx, context, reference);
});

// Caller holds the same business lock as manual entries throughout the document transaction.
exports.postDocument = async (trx, context, kind, documentId, lines, products) => {
    const tracked = lines.filter(line => products.get(line.productId).trackInventory);
    if (!tracked.length) return;
    if (!context.features.includes('INVENTORY')) throw new AppError('FEATURE_DISABLED');
    const current = await repo.latest(trx, context, context.branchId, [...new Set(tracked.map(l => l.productId))]);
    const sale = kind === 'SALE';
    const entries = tracked.map(line => {
        const product = products.get(line.productId);
        const change = units(line.quantity) * (sale ? -1n : 1n);
        const next = fixed(balance(units(current.get(line.productId) || '0'), change));
        current.set(line.productId, next);
        return { business_id: context.businessId, branch_id: context.branchId, created_by: context.userId,
            product_id: line.productId, unit_id: product.unitId, kind, quantity_change: fixed(change),
            balance_after: next, purchase_item_id: sale ? null : line.id,
            invoice_id: sale ? documentId : null, invoice_line: sale ? line.serialNumber : null,
            reference_code: sale ? 'sale:' + documentId + ':' + line.serialNumber : 'purchase:' + line.id };
    });
    await repo.postLines(trx, entries);
};

// Only approved lines with original inventory movements are passed here.
exports.postReturn = async (trx, context, sale, returnId, lines) => {
    if (!lines.length) return;
    if (!context.features.includes('INVENTORY')) throw new AppError('FEATURE_DISABLED');
    const current = await repo.latest(trx, context, context.branchId, lines.map(line => line.productId));
    const entries = lines.map(line => {
        const change = units(line.quantity) * (sale ? 1n : -1n);
        const next = fixed(balance(units(current.get(line.productId) || '0'), change));
        current.set(line.productId, next);
        return { business_id: context.businessId, branch_id: context.branchId, created_by: context.userId,
            product_id: line.productId, unit_id: line.unitId, kind: sale ? 'SALE_RETURN' : 'PURCHASE_RETURN',
            quantity_change: fixed(change), balance_after: next, reference_code: 'return:' + returnId + ':' + line.line };
    });
    await repo.postLines(trx, entries);
};
