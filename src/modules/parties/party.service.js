const repository = require('./party.repository');
const AppError = require('../../shared/errors/app.error');

function present(row) {
    if (!row) throw new AppError('PARTY_NOT_FOUND');
    return { ...row, active: Boolean(row.active) };
}

exports.list = async (context, resource, query) => {
    const rows = await repository.read(context, resource).list(query);
    const { page, limit } = query;
    return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit).map(present) };
};

exports.get = async (context, resource, id) =>
    present(await repository.read(context, resource).get(id));

exports.save = async (context, resource, id, values) => {
    if (['opening_balance', 'credit_limit', 'credit_days'].some(key => Object.hasOwn(values, key))) {
        if (!context.features.includes('ACCOUNTS')) throw new AppError('FEATURE_DISABLED');
        if (!context.permissions.includes('accounts.post')) throw new AppError('PERMISSION_DENIED');
    }
    try {
        return await repository.write(context, resource, async repo => {
            const opening = Object.hasOwn(values, 'opening_balance');
            if (opening && !context.branchId) throw new AppError('BRANCH_ACCESS_DENIED');
            const before = opening && id ? present(await repo.previousOpening(id)).opening_balance : '0';
            if (id) await repo.update(id, values);
            else id = await repo.create(values);
            if (opening) await repo.opening(id, before, values.opening_balance);
            return present(await repo.get(id));
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('PARTY_CONFLICT');
        throw error;
    }
};
