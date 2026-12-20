const db = require('../../config/database');
const defaults = require('./product.defaults');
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
    const select = () => {
        const query = connection(resource + ' as m').where('m.business_id', business_id)
            .select(connection.raw('CAST(m.id AS CHAR) AS id'), 'm.name', 'm.is_active as active',
                'm.created_at as createdAt', 'm.updated_at as updatedAt');
        if (resource === 'categories') return query.select('m.description');
        if (resource === 'units') return query.select('m.code', 'm.dimension');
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
        get: id => select().where('m.id', cast(id)).first(),
        list({ status, page, limit, q, barcode, categoryId }) {
            const query = select();
            if (status !== 'ALL') query.where('m.is_active', status === 'ACTIVE');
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
                const { last } = await table('products').max('product_number as last').first();
                data.product_number = Number(last || 0) + 1;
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
