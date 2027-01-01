const AppError = require('../../shared/errors/app.error');

// Retain exact unsigned BIGINT values, including IDs above Number.MAX_SAFE_INTEGER.
function id(value) {
    if (Number.isSafeInteger(value)) value = String(value);
    if (typeof value !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value)
        || BigInt(value) > 18446744073709551615n) {
        throw new AppError('INVALID_SESSION');
    }
    return value;
}

module.exports = async function resolveAccess(repository, identity, requestedBranch) {
    if (!identity) throw new AppError('AUTHENTICATION_REQUIRED');
    const sessionId = id(identity.sessionId);
    const userId = id(identity.userId);
    const session = await repository.findSession({ sessionId, userId });
    if (!session || session.userStatus !== 'ACTIVE') throw new AppError('INVALID_SESSION');
    if (session.expired) throw new AppError('SESSION_EXPIRED');
    if (session.businessStatus !== 'ACTIVE' || session.typeActive !== 1) {
        throw new AppError('BUSINESS_INACTIVE');
    }
    const businessId = id(session.businessId);
    let branchId = session.branchId === null ? null : id(session.branchId);
    if (branchId && session.branchStatus !== 'ACTIVE') throw new AppError('BRANCH_ACCESS_DENIED');

    const permissions = await repository.permissions(businessId, userId);
    const features = await repository.features(businessId);
    // A branch selection applies to this request only. Never change the user's assignment.
    if (requestedBranch !== undefined && requestedBranch !== branchId) {
        if (!branchId || session.isOwner !== 1 || !features.includes('MULTI_BRANCH')
            || !permissions.includes('branches.view') || typeof requestedBranch !== 'string'
            || !/^[1-9][0-9]{0,19}$/.test(requestedBranch)
            || BigInt(requestedBranch) > 18446744073709551615n
            || !await repository.activeBranch(businessId, requestedBranch)) {
            throw new AppError('BRANCH_ACCESS_DENIED');
        }
        branchId = requestedBranch;
    }
    return Object.freeze({
        sessionId, userId, businessId, branchId,
        businessTypeCode: session.businessTypeCode,
        isOwner: session.isOwner === 1,
        permissions: Object.freeze(permissions),
        features: Object.freeze(features)
    });
};
