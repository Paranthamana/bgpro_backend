const db = require('../../config/database');
const AppError = require('../../shared/errors/app.error');
const defaults = require('./product.defaults');
const allocateBarcode = require('./product.barcode');
const cast = value => db.raw('CAST(? AS UNSIGNED)', [value]);

exports.createDefaults = async (trx, business_id) => {
    await trx('categories').insert(defaults.categories.map(name => ({ business_id, name })));
    await trx('units').insert(defaults.units.map(([code, name, dimension]) => ({
        business_id, code, name, dimension
    })));
};

function scoped(connection, context, resource) {
    const business_id = cast(context.businessId);
    const table = name => connection(name).where({ business_id });
    async function nextBarcode(number) {
        return allocateBarcode(number, code => table('products').where('barcode', code).first('id'));
    }
    async function nextNumber() {
        const { last } = await table('products').max('product_number as last').first();
        return Number(last || 0) + 1;
    }
    const select = (photos = true) => {
        const query = connection(resource + ' as m').where('m.business_id', business_id)
            .select(connection.raw('CAST(m.id AS CHAR) AS id'), 'm.name', 'm.is_active as active',
                'm.created_at as createdAt', 'm.updated_at as updatedAt');
        if (resource === 'categories') return query.select('m.description');
        if (resource === 'units') return query.select('m.code', 'm.dimension');
        query.select('m.base_name as baseName', 'm.variant_label as variant', 'm.size_label as size', 'm.family_key as familyKey');
        if (photos) query.select('m.photo_base64 as photoBase64');
        if (context.permissions.includes('products.view_purchase_price')) {
            query.select('m.purchase_price as purchasePrice');
        }
        return query.join('categories as c', function () {
            this.on('c.id', 'm.category_id').andOn('c.business_id', 'm.business_id');
        }).join('units as u', function () {
            this.on('u.id', 'm.unit_id').andOn('u.business_id', 'm.business_id');
        }).select('m.product_code as productCode', 'm.brand', 'm.barcode', 'm.thickness_mm as thicknessMm',
            'm.selling_price as sellingPrice', 'm.minimum_stock as minimumStock',
            'm.track_inventory as trackInventory', 'm.gst_percent as gstPercent', 'm.hsn_code as hsnCode',
            connection.raw('CAST(m.category_id AS CHAR) AS categoryId'), 'c.name as categoryName',
            connection.raw('CAST(m.unit_id AS CHAR) AS unitId'), 'u.code as unitCode', 'u.dimension');
    };
    return {
        async previewBarcodes(count) {
            const first = await nextNumber();
            return Promise.all(Array.from({ length: count }, (_, i) => nextBarcode(first + i)));
        },
        sameProduct: name => table('products').whereRaw('LOWER(TRIM(name)) = LOWER(TRIM(?))', [name]).first('id'),
        get: id => select().where('m.id', cast(id)).first(),
        list({ status, page, limit, q, barcode, matchName, nameContains, categoryId, photos = false }) {
            const query = select(photos);
            if (status !== 'ALL') query.where('m.is_active', status === 'ACTIVE');
            if (nameContains) query.whereRaw('LOCATE(LOWER(?), LOWER(m.name)) > 0', [nameContains])
                .orderByRaw('LOWER(m.name) = LOWER(?) DESC', [nameContains]);
            if (matchName) query.where(group => group
                .whereRaw('LOWER(m.name) = LOWER(?)', [matchName])
                .orWhereRaw('LOWER(m.base_name) = LOWER(?)', [matchName]));
            if (barcode) query.where('m.barcode', barcode);
            if (categoryId) query.where('m.category_id', cast(categoryId));
            if (q) query.where(group => {
                group.whereRaw('LOCATE(?, m.name) > 0', [q]);
                if (resource === 'units') group.orWhereRaw('LOCATE(?, m.code) > 0', [q]);
                if (resource === 'products') group.orWhere('m.product_code', q)
                    .orWhere('m.barcode', q).orWhereRaw('LOCATE(?, m.brand) > 0', [q]);
            });
            return query.orderBy('m.name').orderBy('m.id').limit(limit + 1).offset((page - 1) * limit);
        },
        active: (name, id) => table(name).where({ id: cast(id), is_active: true }).first('id'),
        hasStockHistory: id => table('stock_movements').where('product_id', cast(id)).first('id'),
        used: id => table('products').where('is_active', true)
            .where(resource === 'units' ? 'unit_id' : 'category_id', cast(id)).first('id'),
        async create(values) {
            const data = { ...values, business_id };
            if (resource === 'products') {
                if (await this.sameProduct(data.name)) throw new AppError('PRODUCT_EXISTS');
                data.product_number = await nextNumber();
                if (!data.barcode) data.barcode = await nextBarcode(data.product_number);
            }
            await connection(resource).insert(data);
            const [rows] = await connection.raw('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
            return rows[0].id;
        },
        update: (id, values) => table(resource).where('id', cast(id)).update(values)
    };
}

exports.read = (context, resource) => scoped(db, context, resource);
exports.write = (context, resource, operation) => db.transaction(async trx => {
    // The same tenant lock protects number allocation and reference activation checks.
    await trx('businesses').where('id', cast(context.businessId)).forUpdate().first('id');
    return operation(scoped(trx, context, resource));
});
