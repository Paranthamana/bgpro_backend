const db = require('../../config/database');
const audit = require('../audit/audit.repository');
const { startSession } = require('./auth.repository');

// Serialize issuance, verification and password changes on the same account lock.
exports.withAccount = (email, purpose, operation, context) => db.transaction(async trx => {
    const user = await trx('users as u')
        .join('businesses as b', 'b.id', 'u.business_id')
        .join('business_types as bt', 'bt.id', 'b.business_type_id')
        .leftJoin('branches as br', function () {
            this.on('br.business_id', 'u.business_id').andOn('br.id', 'u.branch_id');
        })
        .where({ 'u.email': email, 'u.status': 'ACTIVE', 'b.status': 'ACTIVE', 'bt.is_active': 1 })
        .modify(query => {
            if (purpose !== 'VERIFY_EMPLOYEE') return query.whereNotNull('u.email_verified_at');
            query.whereNull('u.email_verified_at').where({
                'u.is_owner': false,
                'u.id': trx.raw('CAST(? AS UNSIGNED)', [context.userId]),
                'u.business_id': trx.raw('CAST(? AS UNSIGNED)', [context.businessId])
            });
        })
        .where(q => q.whereNull('u.branch_id').orWhere('br.status', 'ACTIVE'))
        .forUpdate().first('u.email', trx.raw('CAST(u.id AS CHAR) AS uid'),
            trx.raw('CAST(u.business_id AS CHAR) AS bid'));
    if (!user || user.email.toLowerCase() !== email) return null;

    const scope = { business_id: trx.raw('CAST(? AS UNSIGNED)', [user.bid]),
        user_id: trx.raw('CAST(? AS UNSIGNED)', [user.uid]) };
    const key = { ...scope, purpose };
    const challenges = () => trx('email_challenges').where(key);
    const row = await challenges().forUpdate().first('nonce', 'code_mac', 'failures', 'sends',
        'consumed_at', 'window_start',
        trx.raw('expires_at <= UTC_TIMESTAMP(3) AS expired'),
        trx.raw('issued_at > UTC_TIMESTAMP(3) - INTERVAL 60 SECOND AS cooling'),
        trx.raw('window_start > UTC_TIMESTAMP(3) - INTERVAL 1 HOUR AS inWindow'));

    return operation(user, row, {
        save(nonce, mac) {
            const values = {
                nonce, code_mac: mac, issued_at: trx.fn.now(3), consumed_at: null, failures: 0,
                expires_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 5 MINUTE'),
                sends: row?.inWindow ? row.sends + 1 : 1,
                window_start: row?.inWindow ? row.window_start : trx.fn.now(3)
            };
            return row ? challenges().update(values) : trx('email_challenges').insert({ ...key, ...values });
        },
        fail: () => challenges().increment('failures'),
        async verifyEmail() {
            await challenges().update({ consumed_at: trx.fn.now(3) });
            await trx('users').where({ business_id: scope.business_id, id: scope.user_id })
                .update({ email_verified_at: trx.fn.now(3) });
            await audit.authentication(trx, scope, 'EMAIL_VERIFIED');
        },
        async login(hash) {
            await challenges().update({ consumed_at: trx.fn.now(3) });
            await startSession(trx, scope, hash, 'EMAIL_OTP');
        },
        async reset(passwordHash) {
            await trx('users').where({ business_id: scope.business_id, id: scope.user_id })
                .update({ password_hash: passwordHash });
            await audit.authentication(trx, scope, 'PASSWORD_RESET', 'EMAIL_OTP');
            await trx('email_challenges').where(scope).whereNull('consumed_at')
                .update({ consumed_at: trx.fn.now(3) });
            await trx('user_sessions').where(scope).whereNull('revoked_at')
                .update({ revoked_at: trx.fn.now(3) });
        }
    });
});

exports.invalidate = ({ bid, uid }, purpose, nonce) => db('email_challenges')
    .where({ business_id: db.raw('CAST(? AS UNSIGNED)', [bid]),
        user_id: db.raw('CAST(? AS UNSIGNED)', [uid]), purpose, nonce })
    .whereNull('consumed_at').update({ consumed_at: db.fn.now(3) });
