// A session is the root of trust. All downstream joins retain its tenant.
function createAccessRepository(db) {
    // Compare BIGINT columns as integers even when mysql2 binds a decimal string.
    const unsigned = value => db.raw('CAST(? AS UNSIGNED)', [value]);

    function findSession({ sessionId, userId }) {
        return db('user_sessions as s')
            .join('users as u', function () {
                this.on('u.id', 's.user_id').andOn('u.business_id', 's.business_id');
            })
            .join('businesses as b', 'b.id', 's.business_id')
            .join('business_types as bt', 'bt.id', 'b.business_type_id')
            .leftJoin('branches as br', function () {
                this.on('br.id', 'u.branch_id').andOn('br.business_id', 's.business_id');
            })
            .where({ 's.id': unsigned(sessionId), 's.user_id': unsigned(userId) })
            .whereNull('s.revoked_at')
            .first('u.status as userStatus', 'u.is_owner as isOwner',
                'b.status as businessStatus', 'bt.code as businessTypeCode',
                'bt.is_active as typeActive', 'br.status as branchStatus',
                db.raw('CAST(s.business_id AS CHAR) AS businessId'),
                db.raw('CAST(u.branch_id AS CHAR) AS branchId'),
                db.raw('s.expires_at <= UTC_TIMESTAMP(3) AS expired'));
    }

    function permissions(businessId, userId) {
        return db('user_roles as ur')
            .join('roles as r', function () {
                this.on('r.id', 'ur.role_id').andOn('r.business_id', 'ur.business_id');
            })
            .join('role_permissions as rp', function () {
                this.on('rp.role_id', 'r.id').andOn('rp.business_id', 'r.business_id');
            })
            .join('permissions as p', 'p.id', 'rp.permission_id')
            .where({ 'ur.business_id': unsigned(businessId), 'ur.user_id': unsigned(userId),
                'r.is_active': 1, 'p.is_active': 1 })
            .distinct().pluck('p.code');
    }

    function features(businessId) {
        return db('business_features as bf')
            .join('features as f', 'f.id', 'bf.feature_id')
            .where({ 'bf.business_id': unsigned(businessId), 'bf.is_enabled': 1, 'f.is_active': 1 })
            .pluck('f.code');
    }

    async function activeBranch(businessId, branchId) {
        return Boolean(await db('branches').where({
            business_id: unsigned(businessId), id: unsigned(branchId), status: 'ACTIVE'
        }).first('id'));
    }

    return { findSession, permissions, features, activeBranch };
}

module.exports = createAccessRepository;
