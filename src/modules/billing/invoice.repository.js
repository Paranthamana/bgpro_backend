const audit = require('../audit/audit.repository');
const db = require('../../config/database');
const inventory = require('../inventory/inventory.service');

const AppError = require('../../shared/errors/app.error');
const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;

exports.company = async (trx, context) => {
    const company = await trx('businesses as b').join('branches as r', function () {
        this.on('r.business_id', 'b.id');
    }).where({ 'b.id': cast(context.businessId), 'r.id': cast(context.branchId), 'r.status': 'ACTIVE' })
        .first('b.business_name as name', 'b.legal_name as legalName', 'b.email',
            'b.invoice_profile as profile', 'r.branch_name as branchName',
            ...['mobile', 'address', 'city', 'state', 'postal_code', 'gstin'].map(key =>
                trx.raw('COALESCE(??, ??) AS ??', ['r.' + key, 'b.' + key, key === 'postal_code' ? 'postalCode' : key])));
    if (!company) throw new AppError('BRANCH_ACCESS_DENIED');
    const { profile, ...data } = company;
    return { ...data, ...parse(profile) };
};

exports.profile = (context, data) => db.transaction(async trx => {
    await trx('businesses').where('id', cast(context.businessId)).update({ invoice_profile: JSON.stringify(data) });
    await audit.record(trx, { ...context, branchId: null }, 'INVOICE_PROFILE_UPDATED', 'BUSINESS', context.businessId);
    return data;
});

exports.compose = async (trx, context, input, build) => {
    const business_id = cast(context.businessId);
    const company = await exports.company(trx, context);
    const buyer = await trx('customers').where({ business_id, id: cast(input.customerId), is_active: true })
        .first('name', 'address', 'city', 'state', 'postal_code as postalCode', 'mobile', 'email', 'gstin');
    if (!buyer) throw new AppError('INVALID_INVOICE_REFERENCE');
    const rows = await trx('products as p').join('units as u', function () {
        this.on('p.unit_id', 'u.id').andOn('p.business_id', 'u.business_id');
    }).where({ 'p.business_id': business_id, 'p.is_active': true, 'u.is_active': true })
        .whereIn('p.id', input.items.map(item => cast(item.productId)))
        .select(trx.raw('CAST(p.id AS CHAR) AS id'), 'p.name', 'p.hsn_code', 'p.selling_price', 'p.purchase_price',
            trx.raw('CAST(p.unit_id AS CHAR) AS unitId'), 'p.track_inventory as trackInventory',
            'p.gst_percent', 'u.code', 'u.dimension');
    const products = new Map(rows.map(row => [row.id, row]));
    const document = build(company, buyer, products);
    return { document, products };
};

exports.save = async (trx, context, input, document, products, settlement) => {
    const business_id = cast(context.businessId);
    const branch_id = cast(context.branchId);
    await trx('sales_invoices').insert({ ...settlement, business_id, branch_id, customer_id: input.customerId,
        created_by: cast(context.userId), invoice_number: input.invoiceNumber, invoice_date: input.invoiceDate,
        taxable_amount: document.taxableAmount, gst_amount: document.gstAmount, round_off: document.roundOff,
        total: document.total, document: JSON.stringify(document) });
    const id = (await trx.raw('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id'))[0][0].id;
    await inventory.postDocument(trx, context, 'SALE', id, document.items, products);
    return id;
};
