const repository = require('./branch.repository');
const AppError = require('../../shared/errors/app.error');

function checkScope(context, id) {
    if (!context.isOwner && (!context.branchId || (id && context.branchId !== id))) {
        throw new AppError('BRANCH_ACCESS_DENIED');
    }
}

function ownerOnly(context) {
    if (!context.isOwner) throw new AppError('PERMISSION_DENIED');
}

function present(row) {
    if (!row) throw new AppError('BRANCH_NOT_FOUND');
    return { ...row, isMainBranch: Boolean(row.isMainBranch) };
}

async function write(operation) {
    try {
        return present(await operation);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('BRANCH_CODE_EXISTS');
        throw error;
    }
}

exports.list = async context => {
    checkScope(context);
    return (await repository.list(context)).map(present);
};

exports.get = async (context, id) => {
    checkScope(context, id);
    return present(await repository.get(context, id));
};

exports.canCreate = context => context.isOwner && context.features.includes('MULTI_BRANCH')
    && context.features.includes('BRANCH_CREATION') && context.permissions.includes('branches.create');

exports.create = (context, { values }) => {
    ownerOnly(context);
    return write(repository.create(context, values));
};

exports.update = (context, id, { values, promote }) => {
    checkScope(context, id);
    if (promote) ownerOnly(context);
    return write(repository.change(context, id, row => {
        if (promote && row.status !== 'ACTIVE') throw new AppError('BRANCH_INACTIVE');
        return promote ? { ...values, is_main_branch: true } : values;
    }));
};

exports.setStatus = (context, id, status) => {
    ownerOnly(context);
    return write(repository.change(context, id, row => {
        if (status === 'INACTIVE' && row.isMainBranch) throw new AppError('MAIN_BRANCH_REQUIRED');
        return row.status === status ? {} : { status };
    }));
};
