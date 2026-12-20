const db = require('../../config/database');
const policy = require('./role.policy');
const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);

// All role and user queries are constructed inside one authenticated tenant.
function scoped(connection, businessId) {
    const business_id = cast(businessId);
    const table = name => connection(name).where({ business_id });
    const roles = () => table('roles').select(connection.raw('CAST(id AS CHAR) AS id'),
        'code', 'name', 'description', 'is_active as active', 'is_system as system');

    return {
        list: () => roles().orderBy('code'),
        role: id => roles().where('id', cast(id)).first(),
        user: id => table('users').where('id', cast(id)).first('is_owner as owner', 'status'),
        assigned: userId => roles().whereIn('id', table('user_roles')
            .where('user_id', cast(userId)).select('role_id')).orderBy('code'),
        grants: roleId => connection('permissions').where('is_active', 1)
            .whereIn('id', table('role_permissions').where('role_id', cast(roleId)).select('permission_id'))
            .orderBy('code').pluck('code'),
        activeRoles: ids => roles().whereIn('id', ids.map(cast)).where('is_active', 1).forShare(),
        permissions: codes => connection('permissions').where('is_active', 1)
            .whereIn('code', codes).forShare().select(connection.raw('CAST(id AS CHAR) AS id'), 'code'),
        async create(data) {
            await connection('roles').insert({ business_id, ...data });
            return roles().where('code', data.code).first();
        },
        update: (id, data) => table('roles').where('id', cast(id)).update(data),
        async replacePermissions(roleId, ids) {
            const role_id = cast(roleId);
            await table('role_permissions').where({ role_id }).del();
            if (ids.length) await connection('role_permissions').insert(
                ids.map(id => ({ business_id, role_id, permission_id: cast(id) })));
        },
        async replaceRoles(userId, ids) {
            const user_id = cast(userId);
            await table('user_roles').where({ user_id }).del();
            if (ids.length) await connection('user_roles').insert(
                ids.map(id => ({ business_id, user_id, role_id: cast(id) })));
        }
    };
}

exports.catalogue = () => db('permissions').where('is_active', 1)
    .select('module', 'code', 'name', 'description').orderBy('code');

exports.read = businessId => scoped(db, businessId);
exports.inTransaction = scoped;
exports.write = (businessId, operation) => db.transaction(async trx => {
    // Serialize grant replacement and role status changes for this tenant.
    await trx('businesses').where('id', cast(businessId)).forUpdate().first('id');
    return operation(scoped(trx, businessId), trx);
});

// Called only inside the new business transaction. Defaults start unassigned.
exports.createDefaults = async (trx, businessId, permissions) => {
    const repo = scoped(trx, businessId);
    const available = new Map(permissions.map(p => [p.code, p.id]));
    for (const { code, name, permissions: codes } of policy.defaults) {
        const role = await repo.create({ code, name, is_system: true });
        const ids = codes.filter(key => policy.delegable(key) && available.has(key))
            .map(key => available.get(key));
        await repo.replacePermissions(role.id, ids);
    }
};
