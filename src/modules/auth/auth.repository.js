const audit = require('../audit/audit.repository');
const db = require('../../config/database');
const unsigned = value => db.raw('CAST(? AS UNSIGNED)', [value]);

exports.findAccount = identifier => db('users').where(identifier)
    .first(db.raw('CAST(id AS CHAR) AS userId'), 'password_hash');

// Verify the password outside the lock, then recheck the locked account before replacement.
exports.replaceSession = (account, identifier, hash) => db.transaction(async trx => {
    const user = await trx('users as u')
        .join('businesses as b', 'b.id', 'u.business_id')
        .join('business_types as bt', 'bt.id', 'b.business_type_id')
        .leftJoin('branches as br', function () {
            this.on('br.business_id', 'u.business_id').andOn('br.id', 'u.branch_id');
        })
        .where(identifier.email ? { 'u.email': identifier.email } : { 'u.mobile': identifier.mobile })
        .where({ 'u.id': unsigned(account.userId), 'u.status': 'ACTIVE',
            'b.status': 'ACTIVE', 'bt.is_active': 1 })
        .where(q => q.whereNull('u.branch_id').orWhere('br.status', 'ACTIVE'))
        .forUpdate().first('u.password_hash', trx.raw('CAST(u.business_id AS CHAR) AS businessId'));
    if (!user || user.password_hash !== account.password_hash) return false;

    const scope = { business_id: unsigned(user.businessId), user_id: unsigned(account.userId) };
    return exports.startSession(trx, scope, hash, identifier.email ? 'EMAIL_PASSWORD' : 'MOBILE_PASSWORD');
});

exports.startSession = async (trx, scope, hash, method) => {
    await trx('user_sessions').where(scope).whereNull('revoked_at').update({ revoked_at: trx.fn.now(3) });
    await trx('user_sessions').insert({
        ...scope, session_token_hash: hash,
        // Persistent until logout/replacement/revocation. The schema requires a date.
        expires_at: '9999-12-31 23:59:59.999'
    });
    await trx('users').where({ id: scope.user_id, business_id: scope.business_id })
        .update({ last_login_at: trx.fn.now(3) });
    await audit.authentication(trx, scope, 'LOGIN', method);
    return true;
};

exports.findSession = hash => db('user_sessions').where({ session_token_hash: hash })
    .whereNull('revoked_at').first(db.raw('CAST(id AS CHAR) AS sessionId'),
        db.raw('CAST(user_id AS CHAR) AS userId'),
        db.raw('expires_at <= UTC_TIMESTAMP(3) AS expired'));

exports.revoke = ({ sessionId, userId }) => db.transaction(async trx => {
    const key = { id: unsigned(sessionId), user_id: unsigned(userId) };
    const count = await trx('user_sessions').where(key).whereNull('revoked_at').update({ revoked_at: trx.fn.now(3) });
    if (count) {
        const row = await trx('user_sessions').where(key).first(trx.raw('CAST(business_id AS CHAR) AS business_id'));
        await audit.authentication(trx, { ...row, user_id: key.user_id }, 'LOGOUT');
    }
    return count;
});
