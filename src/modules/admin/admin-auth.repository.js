const db = require('../../config/database');
const AppError = require('../../shared/errors/app.error');
const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);

exports.audit = (trx, adminId, action, details = {}, businessId = null, key = null) =>
    trx('super_admin_audit_logs').insert({
        admin_id: cast(adminId), business_id: businessId && cast(businessId),
        action, details: JSON.stringify(details), request_key: key
    });

exports.bootstrap = (email, passwordHash) => db.transaction(async trx => {
    if (await trx('super_admins').forUpdate().first('id')) throw new AppError('ADMIN_CONFLICT');
    const [id] = await trx('super_admins').insert({ email, password_hash: passwordHash });
    await exports.audit(trx, id, 'ADMIN_BOOTSTRAP');
});

exports.account = email => db('super_admins').where({ email })
    .first(db.raw('CAST(id AS CHAR) AS id'), 'password_hash');

exports.login = (account, tokenHash) => db.transaction(async trx => {
    const admin_id = cast(account.id);
    const user = await trx('super_admins').where({ id: admin_id, status: 'ACTIVE' })
        .forUpdate().first('password_hash');
    if (!user || user.password_hash !== account.password_hash) throw new AppError('INVALID_CREDENTIALS');
    await trx('super_admin_sessions').where({ admin_id }).whereNull('revoked_at')
        .update({ revoked_at: trx.fn.now(3) });
    await trx('super_admin_sessions').insert({ admin_id, token_hash: tokenHash,
        expires_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 8 HOUR') });
    await trx('super_admins').where({ id: admin_id }).update({ last_login_at: trx.fn.now(3) });
    await exports.audit(trx, account.id, 'ADMIN_LOGIN');
});

exports.identity = tokenHash => db('super_admin_sessions as s')
    .join('super_admins as a', 'a.id', 's.admin_id')
    .where({ 's.token_hash': tokenHash, 'a.status': 'ACTIVE' }).whereNull('s.revoked_at')
    .where('s.expires_at', '>', db.fn.now(3))
    .first(db.raw('CAST(a.id AS CHAR) AS id'), db.raw('CAST(s.id AS CHAR) AS sessionId'),
        'a.email', 's.expires_at as expiresAt');

exports.logout = admin => db.transaction(async trx => {
    await trx('super_admin_sessions').where({ admin_id: cast(admin.id), id: cast(admin.sessionId) })
        .whereNull('revoked_at').update({ revoked_at: trx.fn.now(3) });
    await exports.audit(trx, admin.id, 'ADMIN_LOGOUT');
});
