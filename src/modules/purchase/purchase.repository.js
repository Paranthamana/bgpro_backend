const db = require('../../config/database');
const invoiceRepository = require('../billing/invoice.repository');
const inventory = require('../inventory/inventory.service');
const AppError = require('../../shared/errors/app.error');
const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);
const asId = (column, alias) => db.raw('CAST(?? AS CHAR) AS ??', [column, alias]);

function scoped(trx, context) {
    const business_id = cast(context.businessId);
    const branch_id = cast(context.branchId);
    const user = cast(context.userId);
    const tenant = table => trx(table).where({ business_id });
    const purchases = () => tenant('purchases').where({ branch_id });
    const lines = id => tenant('purchase_items').where('purchase_id', cast(id));
    const summary = () => purchases().select(asId('id', 'id'), asId('branch_id', 'branchId'),
        asId('supplier_id', 'supplierId'), 'supplier_name as supplierName', 'supplier_gstin as supplierGstin',
        'invoice_number as invoiceNumber', trx.raw('CAST(invoice_date AS CHAR) AS invoiceDate'),
        'status', 'tax_mode as taxMode', 'subtotal', 'discount', 'taxable_amount as taxableAmount',
        'gst_amount as gstAmount', 'additional_charges as additionalCharges', 'round_off as roundOff', 'total',
        'initial_payment_method as initialPaymentMethod', 'paid_amount as paidAmount', 'returned_amount as returnedAmount',
        'credit_applied as creditApplied', 'balance', 'payment_status as paymentStatus', 'version',
        asId('created_by', 'createdBy'), asId('updated_by', 'updatedBy'), asId('finalized_by', 'finalizedBy'),
        'finalized_at as finalizedAt', 'created_at as createdAt', 'updated_at as updatedAt');
    return {
        trx,
        list({ page, limit, status, supplierId, paymentStatus, from, to, q }) {
            const query = summary();
            if (status) query.where({ status });
            if (supplierId) query.where('supplier_id', cast(supplierId));
            if (paymentStatus) query.where('payment_status', paymentStatus);
            if (from) query.where('invoice_date', '>=', from);
            if (to) query.where('invoice_date', '<=', to);
            if (q) query.where(group => group.whereRaw('LOCATE(?, invoice_number) > 0', [q])
                .orWhereRaw('LOCATE(?, supplier_name) > 0', [q]));
            return query.orderBy('invoice_date', 'desc').orderBy('purchases.id', 'desc')
                .limit(limit + 1).offset((page - 1) * limit);
        },
        async get(id, lock = false) {
            const query = summary().select('invoice_details as invoice').where('id', cast(id));
            if (lock) query.forUpdate();
            const row = await query.first();
            if (!row) throw new AppError('PURCHASE_NOT_FOUND');
            if (typeof row.invoice === 'string') row.invoice = JSON.parse(row.invoice);
            row.items = await lines(id).select(asId('id', 'id'), asId('product_id', 'productId'),
                'product_name as productName', asId('unit_id', 'unitId'), 'unit_code as unitCode',
                'quantity', 'unit_price as unitPrice', 'subtotal', 'discount', 'gst_percent as gstPercent',
                'taxable_amount as taxableAmount', 'gst_amount as gstAmount', 'total').orderBy('purchase_items.id');
            return row;
        },
        company: () => invoiceRepository.company(trx, context),
        receive: (row, products) => inventory.postDocument(trx, context, 'PURCHASE', row.id, row.items, products),
        supplier: id => tenant('suppliers').where({ id: cast(id), is_active: true }).forUpdate()
            .first('name', 'gstin', 'address', 'mobile', 'email', 'city', 'state', 'postal_code as postalCode',
                'credit_limit', 'opening_balance'),
        products: ids => trx('products as p').join('units as u', function () {
            this.on('u.business_id', 'p.business_id').andOn('u.id', 'p.unit_id');
        }).where({ 'p.business_id': business_id, 'p.is_active': true, 'u.is_active': true })
            .whereIn('p.id', ids.map(cast)).select(asId('p.id', 'id'), 'p.name', 'p.hsn_code',
                asId('p.unit_id', 'unitId'), 'p.track_inventory as trackInventory', 'u.code', 'u.dimension').forShare(),
        async outstanding(supplierId) {
            const row = await tenant('purchases').where({ supplier_id: cast(supplierId), status: 'RECEIVED' })
                .sum('balance as due').first();
            return row.due || '0.0000';
        },
        async save(id, header, items) {
            if (id) {
                await this.update(id, header);
                await lines(id).del();
            } else {
                await trx('purchases').insert({ ...header, business_id, branch_id, created_by: user, updated_by: user });
                id = (await trx.raw('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id'))[0][0].id;
            }
            await trx('purchase_items').insert(items.map(item => ({ ...item, business_id, purchase_id: id })));
            return this.get(id);
        },
        update(id, values) {
            const patch = { ...values, updated_by: user, version: trx.raw('version + 1') };
            if (values.status) Object.assign(patch, { finalized_by: user, finalized_at: trx.fn.now(3) });
            return purchases().where('id', cast(id)).update(patch);
        }
    };
}

exports.read = (context, fn) => db.transaction(trx => fn(scoped(trx, context)));
exports.write = (context, fn) => db.transaction(async trx => {
    // Serialize receipts across branches before reading the supplier's cumulative credit exposure.
    await trx('businesses').where('id', cast(context.businessId)).forUpdate().first('id');
    return fn(scoped(trx, context));
});
