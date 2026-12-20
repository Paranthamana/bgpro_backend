const db = require('../../config/database');
const roles = require('../roles/role.repository');
const cast = value => db.raw('CAST(? AS UNSIGNED)', [value]);

function scoped(connection, context) {
    const business_id = cast(context.businessId);
    const staff = () => {
        const query = connection('users').where({ business_id, is_owner: false });
        if (!context.isOwner) {
            if (!context.branchId) return query.whereRaw('1 = 0');
            query.where({ branch_id: cast(context.branchId) });
        }
        return query;
    };
    const profile = () => staff().select(connection.raw('CAST(users.id AS CHAR) AS id'),
        connection.raw('CAST(branch_id AS CHAR) AS branchId'), 'employee_number as number',
        'full_name as fullName', 'mobile', 'email', 'preferred_language as preferredLanguage',
        'status', 'email_verified_at as emailVerifiedAt', 'last_login_at as lastLoginAt');
    const row = id => staff().where('id', cast(id));
    const get = id => profile().where('id', cast(id)).first();
    const scope = id => ({ business_id, user_id: cast(id) });
    return {
        get,
        roles: roles.inTransaction(connection, context.businessId),
        list: ({ page, limit }) => profile().orderBy('employee_number').limit(limit + 1).offset((page - 1) * limit),
        activity: (id, { page, limit }) => connection('user_sessions').where(scope(id))
            .select('created_at as loginAt', 'revoked_at as revokedAt', 'expires_at as expiresAt',
                connection.raw('revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3) AS active'))
            .orderBy('id', 'desc').limit(limit + 1).offset((page - 1) * limit),
        branch: id => connection('branches').where({ business_id, id: cast(id), status: 'ACTIVE' })
            .forShare().first('id'),
        lock: id => profile().where('id', cast(id)).forUpdate().first(),
        async insert(values, branchId) {
            const { last } = await staff().max('employee_number as last').first();
            const employee_number = Number(last || 0) + 1;
            await connection('users').insert({ ...values, business_id, employee_number, branch_id: cast(branchId) });
            return profile().where({ employee_number }).first();
        },
        update: (id, values) => row(id).update(values),
        transfer: (id, branchId) => row(id).update({ branch_id: cast(branchId) }),
        async invalidate(id) {
            await connection('email_challenges').where(scope(id)).whereNull('consumed_at')
                .update({ consumed_at: connection.fn.now(3) });
            await connection('user_sessions').where(scope(id)).whereNull('revoked_at')
                .update({ revoked_at: connection.fn.now(3) });
        }
    };
}

exports.read = context => scoped(db, context);

// Lock before checking capacity or allocating the next per-business employee number.
exports.write = (context, operation) => db.transaction(async trx => {
    await trx('businesses').where('id', cast(context.businessId)).forUpdate().first('id');
    return operation(scoped(trx, context), trx);
});
