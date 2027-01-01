const repository = require('./product.repository');
const AppError = require('../../shared/errors/app.error');

function present(row) {
    if (!row) throw new AppError('CATALOGUE_NOT_FOUND');
    const result = { ...row, active: Boolean(row.active) };
    if ('trackInventory' in row) result.trackInventory = Boolean(row.trackInventory);
    return result;
}

exports.list = async (context, resource, query) => {
    const rows = await repository.read(context, resource).list(query);
    const { page, limit } = query;
    return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit).map(present) };
};

// Advisory only. Creation assigns the final code under the business lock.
exports.previewBarcodes = async (context, count) => ({
    barcodes: await repository.read(context, 'products').previewBarcodes(count)
});

exports.get = async (context, resource, id) =>
    present(await repository.read(context, resource).get(id));

async function validateReferences(repo, categoryId, unitId) {
    if (!await repo.active('categories', categoryId) || !await repo.active('units', unitId)) {
        throw new AppError('INVALID_PRODUCT_REFERENCE');
    }
}

function describe(values, current) {
    if (!current && !values.variant_label && !values.size_label) return values;
    if (current && !['name','variant_label','size_label'].some(k => Object.hasOwn(values, k))) return values;
    const base = values.name ?? current?.baseName ?? current?.name;
    const variant = Object.hasOwn(values, 'variant_label') ? values.variant_label : current?.variant;
    const size = Object.hasOwn(values, 'size_label') ? values.size_label : current?.size;
    const name = [base, variant, size].filter(Boolean).join(' · ');
    if (name.length > 200) throw new AppError('INVALID_CATALOGUE_INPUT');
    return { ...values, name, base_name: variant || size ? base : null };
}

exports.save = async (context, resource, id, values) => {
    const { variants = [], ...primary } = values;
    values = primary;
    if ([primary, ...variants].some(row => Object.hasOwn(row, 'purchase_price'))
        && !context.permissions.includes('products.view_purchase_price')) {
        throw new AppError('PERMISSION_DENIED');
    }
    try {
        return await repository.write(context, resource, async repo => {
            const current = id ? present(await repo.get(id)) : null;
            if (resource === 'products') {
                if (current && ((values.unit_id !== undefined && values.unit_id !== current.unitId)
                    || (values.track_inventory !== undefined && values.track_inventory !== current.trackInventory))
                    && await repo.hasStockHistory(id)) throw new AppError('STOCK_PRODUCT_LOCKED');
                await validateReferences(repo, values.category_id ?? current.categoryId,
                    values.unit_id ?? current.unitId);
                if (variants.length) {
                    const family_key = require('node:crypto').randomUUID();
                    const rows = [primary, ...variants.map(row => ({
                        ...primary, barcode: null, variant_label: null, size_label: null, ...row
                    }))].map(row => describe({ ...row, family_key }));
                    if (new Set(rows.map(row => row.name.toLowerCase())).size !== rows.length) {
                        throw new AppError('CATALOGUE_CONFLICT');
                    }
                    const ids = [];
                    for (const row of rows) ids.push(await repo.create(row));
                    const first = present(await repo.get(ids[0]));
                    return { ...first, variantIds: ids };
                }
                values = describe(values, current);
            }
            if (id) await repo.update(id, values);
            else id = await repo.create(values);
            return present(await repo.get(id));
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('CATALOGUE_CONFLICT');
        throw error;
    }
};

exports.status = (context, resource, id, active) => repository.write(context, resource, async repo => {
    const current = present(await repo.get(id));
    if (current.active === active) return current;
    if (resource === 'products' && active) {
        await validateReferences(repo, current.categoryId, current.unitId);
    }
    if (resource !== 'products' && !active && await repo.used(id)) {
        throw new AppError('CATALOGUE_IN_USE');
    }
    await repo.update(id, { is_active: active });
    return present(await repo.get(id));
});
