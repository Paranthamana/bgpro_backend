const audit = require('../audit/audit.repository');
const repository = require('./role.repository');
const { delegable } = require('./role.policy');
const AppError = require('../../shared/errors/app.error');

function describe(row) {
    if (!row) throw new AppError('ROLE_NOT_FOUND');
    return { ...row, active: Boolean(row.active), system: Boolean(row.system) };
}

function protectOwner(code) {
    if (code === 'OWNER') throw new AppError('OWNER_PROTECTED');
}

function ownerWrite(context, operation) {
    if (!context.isOwner) throw new AppError('PERMISSION_DENIED');
    return repository.write(context.businessId, operation);
}

async function grant(repo, context, role, codes) {
    if (codes.some(code => !delegable(code) || !context.permissions.includes(code))) {
        throw new AppError('INVALID_ROLE_PERMISSIONS');
    }
    const rows = codes.length ? await repo.permissions(codes) : [];
    if (rows.length !== codes.length) throw new AppError('INVALID_ROLE_PERMISSIONS');
    await repo.replacePermissions(role.id, rows.map(row => row.id));
    return { ...role, permissions: [...codes].sort() };
}

exports.catalogue = async context => (await repository.catalogue()).map(row => ({
    ...row, assignable: context.isOwner && context.permissions.includes('permissions.assign')
        && context.permissions.includes(row.code) && delegable(row.code)
}));

exports.list = async context => (await repository.read(context.businessId).list()).map(describe);

exports.get = async (context, id) => {
    const repo = repository.read(context.businessId);
    const role = describe(await repo.role(id));
    return { ...role, permissions: await repo.grants(id) };
};

exports.create = async (context, { permissions, ...data }) => {
    protectOwner(data.code);
    try {
        return await ownerWrite(context, async (repo, trx) => {
            const role = describe(await repo.create(data));
            const result = await grant(repo, context, role, permissions);
            await audit.record(trx, { ...context, branchId: null }, 'ROLE_CREATED', 'ROLE', role.id,
                { permissions: result.permissions });
            return result;
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('ROLE_CODE_EXISTS');
        throw error;
    }
};

exports.update = (context, id, data) => ownerWrite(context, async (repo, trx) => {
    const role = describe(await repo.role(id));
    protectOwner(role.code);
    const changedFields = Object.keys(data).filter(key => data[key] !== (key === 'is_active' ? role.active : role[key]));
    if (!changedFields.length) return role;
    await repo.update(id, data);
    const action = data.is_active === undefined ? 'ROLE_UPDATED' : data.is_active ? 'ROLE_ACTIVATED' : 'ROLE_DEACTIVATED';
    await audit.record(trx, { ...context, branchId: null }, action, 'ROLE', id, { changedFields });
    return describe(await repo.role(id));
});

exports.setPermissions = (context, id, codes) => ownerWrite(context, async (repo, trx) => {
    const role = describe(await repo.role(id));
    protectOwner(role.code);
    const previousPermissions = await repo.grants(id);
    const result = await grant(repo, context, role, codes);
    if (previousPermissions.join() !== result.permissions.join()) {
        await audit.record(trx, { ...context, branchId: null }, 'PERMISSIONS_CHANGED', 'ROLE', id,
            { previousPermissions, permissions: result.permissions });
    }
    return result;
});

exports.userRoles = async (context, userId) => {
    if (!context.isOwner) throw new AppError('PERMISSION_DENIED');
    const repo = repository.read(context.businessId);
    if (!await repo.user(userId)) throw new AppError('USER_NOT_FOUND');
    return (await repo.assigned(userId)).map(describe);
};

async function assignRoles(repo, userId, ids) {
    const user = await repo.user(userId);
    if (!user) throw new AppError('USER_NOT_FOUND');
    if (user.owner) throw new AppError('OWNER_PROTECTED');
    const roles = ids.length ? await repo.activeRoles(ids) : [];
    if (roles.length !== ids.length) throw new AppError('INVALID_ROLE_ASSIGNMENT');
    for (const role of roles) protectOwner(role.code);
    await repo.replaceRoles(userId, ids);
    return roles.map(describe);
}

exports.assign = (context, userId, ids) => ownerWrite(context, async (repo, trx) => {
    const previousRoles = (await repo.assigned(userId)).map(row => row.id).sort();
    const result = await assignRoles(repo, userId, ids);
    const roleIds = result.map(row => row.id).sort();
    if (previousRoles.join() !== roleIds.join()) {
        await audit.record(trx, { ...context, branchId: null }, 'USER_ROLES_CHANGED', 'USER', userId,
            { previousRoles, roleIds });
    }
    return result;
});
exports.assignRoles = assignRoles;
