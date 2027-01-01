const db = require('../../config/database');
const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);
const asId = (column, name) => db.raw('CAST(?? AS CHAR) AS ??', [column, name]);
const page = (query, filters) => query.limit(filters.limit + 1).offset((filters.page - 1) * filters.limit);

exports.movements = (trx, context, branchId = context.branchId) => trx('stock_movements')
    .where({ business_id: cast(context.businessId), branch_id: cast(branchId) });

exports.lock = (trx, context) => trx('businesses').where('id', cast(context.businessId)).forUpdate().first('id');
exports.write = (context, run) => db.transaction(async trx => {
    await exports.lock(trx, context);
    return run(trx);
});

exports.destinations = context => db('branches')
    .where({ business_id: cast(context.businessId), status: 'ACTIVE' })
    .whereNot('id', cast(context.branchId))
    .select(asId('id', 'id'), 'branch_name as branchName', 'branch_code as branchCode')
    .orderBy('branch_name').orderBy('id');

exports.destination = (trx, context, id) => trx('branches')
    .where({ business_id: cast(context.businessId), id: cast(id), status: 'ACTIVE' }).forShare().first('id');

function products(trx, context) {
    return trx('products as p').join('units as u', function () {
        this.on('u.business_id', 'p.business_id').andOn('u.id', 'p.unit_id');
    }).where('p.business_id', cast(context.businessId));
}

exports.product = (trx, context, productId) => products(trx, context)
    .where({ 'p.id': cast(productId), 'p.is_active': 1, 'u.is_active': 1, 'p.track_inventory': 1 })
    .first(asId('u.id', 'unitId'), 'u.dimension', 'p.purchase_price as purchasePrice');

exports.stock = (context, filters, low) => {
    const query = products(db, context)
        .joinRaw(`LEFT JOIN stock_movements m ON m.business_id = p.business_id AND m.id = (
            SELECT MAX(s.id) FROM stock_movements s WHERE s.business_id = p.business_id
            AND s.branch_id = CAST(? AS UNSIGNED) AND s.product_id = p.id)`, [context.branchId])
        .where('p.track_inventory', 1)
        .select(asId('p.id', 'productId'), 'p.product_code as productCode', 'p.name', 'p.is_active as active',
            'u.code as unitCode', 'u.dimension', 'p.minimum_stock as minimumStock',
            db.raw('COALESCE(m.balance_after, 0) AS quantity'),
            db.raw('COALESCE(m.balance_after, 0) <= p.minimum_stock AS lowStock'));
    if (filters.productId) query.where('p.id', cast(filters.productId));
    if (low) query.where('p.is_active', 1).whereRaw('COALESCE(m.balance_after, 0) <= p.minimum_stock');
    if (filters.q) query.where(group => group.whereRaw('LOCATE(?, p.name) > 0', [filters.q])
        .orWhere('p.product_code', filters.q).orWhere('p.barcode', filters.q));
    return page(query.orderBy('p.name').orderBy('p.id'), filters);
};

exports.history = (context, filters) => {
    const query = db('stock_movements as m').join('units as u', function () {
        this.on('u.business_id', 'm.business_id').andOn('u.id', 'm.unit_id');
    }).leftJoin('branches as b', function () {
        this.on('b.business_id', 'm.business_id').andOn('b.id', 'm.other_branch_id');
    }).where({ 'm.business_id': cast(context.businessId), 'm.branch_id': cast(context.branchId) })
        .select(asId('m.id', 'id'), asId('m.product_id', 'productId'), 'u.code as unitCode',
            'm.kind', 'm.quantity_change as quantityChange', 'm.balance_after as balanceAfter',
            'm.reference_code as reference', asId('m.other_branch_id', 'otherBranchId'),
            'b.branch_name as otherBranchName',
            asId('m.invoice_id', 'invoiceId'), 'm.invoice_line as invoiceLine',
            asId('m.purchase_item_id', 'purchaseItemId'), 'm.reason',
            asId('m.created_by', 'createdBy'), 'm.created_at as createdAt');
    if (filters.productId) query.where('m.product_id', cast(filters.productId));
    if (filters.kind) query.where('m.kind', filters.kind);
    return page(query.orderBy('m.id', 'desc'), filters);
};

exports.replay = (trx, context, reference) => exports.movements(trx, context)
    .where('reference_code', reference).first(asId('id', 'id'), asId('product_id', 'productId'),
        'kind', 'quantity_change as quantityChange', 'balance_after as balanceAfter', 'reason',
        asId('other_branch_id', 'otherBranchId'), 'reference_code as reference');

exports.append = (trx, context, branchId, entry) => trx('stock_movements').insert({
    business_id: context.businessId, branch_id: branchId, created_by: context.userId, ...entry
});

exports.latest = async (trx, context, branchId, ids) => {
    const last = exports.movements(trx, context, branchId).whereIn('product_id', ids.map(cast))
        .groupBy('product_id').max('id');
    const rows = await exports.movements(trx, context, branchId).whereIn('id', last)
        .select(asId('product_id', 'productId'), 'balance_after as balance');
    return new Map(rows.map(row => [row.productId, row.balance]));
};

exports.postLines = (trx, entries) => trx('stock_movements').insert(entries);
