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

exports.get = async (context, resource, id) =>
    present(await repository.read(context, resource).get(id));

async function validateReferences(repo, categoryId, unitId) {
    if (!await repo.active('categories', categoryId) || !await repo.active('units', unitId)) {
        throw new AppError('INVALID_PRODUCT_REFERENCE');
    }
}

exports.save = async (context, resource, id, values) => {
    if (Object.hasOwn(values, 'purchase_price') && !context.permissions.includes('products.view_purchase_price')) {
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
