const repository = require('./admin-auth.repository');
const { hashPassword, verifyPassword } = require('../../shared/security/password');
const { hashToken, issueToken } = require('../../shared/security/session-token');
const AppError = require('../../shared/errors/app.error');

exports.bootstrap = async ({ email, password }) => {
    if (password.trim().length < 16) throw new AppError('INVALID_ADMIN_REQUEST');
    await repository.bootstrap(email, await hashPassword(password));
};

exports.login = async ({ email, password }) => {
    const account = await repository.account(email);
    if (!await verifyPassword(password, account?.password_hash)) throw new AppError('INVALID_CREDENTIALS');
    const token = 'bgsa_' + issueToken();
    await repository.login(account, hashToken(token));
    return { tokenType: 'Bearer', token, expiresInSeconds: 28800 };
};

exports.authenticate = async header => {
    if (!header) throw new AppError('AUTHENTICATION_REQUIRED');
    const match = /^Bearer (bgsa_[a-zA-Z0-9_-]{43})$/.exec(header);
    const admin = match && await repository.identity(hashToken(match[1]));
    if (!admin) throw new AppError('INVALID_SESSION');
    return Object.freeze(admin);
};

exports.logout = repository.logout;
