const audit = require('../audit/audit.repository');
const repository = require('./employee.repository');
const { assignRoles } = require('../roles/role.service');
const { requireEmployeeCapacity } = require('../subscriptions/subscription.service');
const { hashPassword } = require('../../shared/security/password');
const AppError = require('../../shared/errors/app.error');

function requireOwner(context) {
    if (!context.isOwner) throw new AppError('PERMISSION_DENIED');
}

function present(row) {
    if (!row) throw new AppError('EMPLOYEE_NOT_FOUND');
    const { number, ...profile } = row;
    return { ...profile, employeeCode: number == null ? null : 'EMP' + String(number).padStart(3, '0') };
}

function pageOf(rows, { page, limit }) {
    return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit) };
}

async function activeBranch(repo, branchId) {
    if (!branchId || !await repo.branch(branchId)) throw new AppError('BRANCH_ACCESS_DENIED');
}

async function write(context, operation) {
    requireOwner(context);
    try {
        return await repository.write(context, operation);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw new AppError('EMPLOYEE_CONFLICT');
        throw error;
    }
}

exports.list = async (context, page) => {
    if (!context.isOwner && !context.branchId) throw new AppError('BRANCH_ACCESS_DENIED');
    return pageOf((await repository.read(context).list(page)).map(present), page);
};

exports.get = async (context, id) => present(await repository.read(context).get(id));

exports.create = async (context, { values, password, branchId, roleIds }) => {
    requireOwner(context);
    if (branchId !== context.branchId && !context.features.includes('MULTI_BRANCH')) {
        throw new AppError('FEATURE_DISABLED');
    }
    if (roleIds.length && !context.permissions.includes('roles.assign')) throw new AppError('PERMISSION_DENIED');
    const password_hash = await hashPassword(password);
    return write(context, async (repo, trx) => {
        await requireEmployeeCapacity(context.businessId, trx);
        await activeBranch(repo, branchId);
        const employee = present(await repo.insert({ ...values, password_hash }, branchId));
        if (roleIds.length) await assignRoles(repo.roles, employee.id, roleIds);
        await audit.record(trx, { ...context, branchId: null }, 'EMPLOYEE_CREATED', 'USER', employee.id,
            { newBranchId: branchId, roleIds });
        return employee;
    });
};

exports.update = (context, id, values) => write(context, async (repo, trx) => {
    const current = present(await repo.lock(id));
    const emailChanged = values.email !== undefined && values.email !== current.email;
    const mobileChanged = values.mobile !== undefined && values.mobile !== current.mobile;
    if (emailChanged) values.email_verified_at = null;
    if (mobileChanged) values.mobile_verified_at = null;
    const keys = { full_name: 'fullName', preferred_language: 'preferredLanguage' };
    const changedFields = Object.keys(values).filter(key => values[key] !== current[keys[key] || key]);
    await repo.update(id, values);
    if (changedFields.length) await audit.record(trx, { ...context, branchId: null },
        'EMPLOYEE_UPDATED', 'USER', id, { changedFields });
    if (emailChanged || mobileChanged) await repo.invalidate(id);
    return present(await repo.get(id));
});

exports.transfer = (context, id, branchId) => write(context, async (repo, trx) => {
    const current = present(await repo.lock(id));
    await activeBranch(repo, branchId);
    if (current.branchId !== branchId) {
        await repo.transfer(id, branchId);
        await audit.record(trx, { ...context, branchId: null }, 'EMPLOYEE_TRANSFERRED', 'USER', id,
            { previousBranchId: current.branchId, newBranchId: branchId });
        await repo.invalidate(id);
    }
    return present(await repo.get(id));
});

exports.status = (context, id, status) => write(context, async (repo, trx) => {
    const employee = present(await repo.lock(id));
    if (employee.status === status) return employee;
    if (employee.status === 'LOCKED') throw new AppError('EMPLOYEE_LOCKED');
    if (status === 'ACTIVE') {
        await requireEmployeeCapacity(context.businessId, trx);
        await activeBranch(repo, employee.branchId);
    }
    await repo.update(id, { status });
    await audit.record(trx, { ...context, branchId: null }, 'EMPLOYEE_STATUS_CHANGED', 'USER', id,
        { previousStatus: employee.status, status });
    if (status === 'INACTIVE') await repo.invalidate(id);
    return present(await repo.get(id));
});

exports.reset = async (context, id, password) => {
    requireOwner(context);
    const password_hash = await hashPassword(password);
    await write(context, async (repo, trx) => {
        present(await repo.lock(id));
        await repo.update(id, { password_hash });
        await audit.record(trx, { ...context, branchId: null }, 'EMPLOYEE_PASSWORD_RESET', 'USER', id);
        await repo.invalidate(id);
    });
};

exports.activity = async (context, id, page) => {
    requireOwner(context);
    const repo = repository.read(context);
    present(await repo.get(id));
    const rows = await repo.activity(id, page);
    return pageOf(rows.map(row => ({ ...row, active: Boolean(row.active) })), page);
};
