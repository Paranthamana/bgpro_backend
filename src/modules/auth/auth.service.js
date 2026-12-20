const repository = require('./auth.repository');
const { verifyPassword } = require('../../shared/security/password');
const { issueToken, hashToken } = require('../../shared/security/session-token');
const AppError = require('../../shared/errors/app.error');

exports.login = async ({ identifier, password }) => {
    const account = await repository.findAccount(identifier);
    if (!await verifyPassword(password, account?.password_hash)) {
        throw new AppError('INVALID_CREDENTIALS');
    }
    const token = issueToken();
    if (!await repository.replaceSession(account, identifier, hashToken(token))) {
        throw new AppError('INVALID_CREDENTIALS');
    }
    return { tokenType: 'Bearer', token };
};

exports.authenticate = async token => {
    const session = await repository.findSession(hashToken(token));
    if (!session) throw new AppError('INVALID_SESSION');
    if (session.expired) throw new AppError('SESSION_EXPIRED');
    return Object.freeze({ sessionId: session.sessionId, userId: session.userId });
};

exports.logout = identity => repository.revoke(identity);
