const { randomBytes, randomInt, createHmac, timingSafeEqual } = require('node:crypto');
const repository = require('./signup.repository');
const smtp = require('../../shared/email/smtp');
const { hashPassword } = require('../../shared/security/password');
const { issueToken, hashToken } = require('../../shared/security/session-token');
const AppError = require('../../shared/errors/app.error');
const policy = require('./signup.policy');

function emailKey(email) {
    const key = process.env.EMAIL_OTP_KEY;
    if (!/^[0-9a-f]{64}$/i.test(key || '')) throw new AppError('EMAIL_UNAVAILABLE');
    return createHmac('sha256', Buffer.from(key, 'hex')).update('signup-email:' + email).digest();
}

function codeMac(email, nonce, code) {
    return createHmac('sha256', Buffer.from(process.env.EMAIL_OTP_KEY, 'hex'))
        .update('signup-code:').update(nonce).update(email).update(code).digest();
}

exports.request = async email => {
    const key = emailKey(email);
    const send = smtp.createMailer();
    const nonce = randomBytes(16);
    const code = String(randomInt(1000000)).padStart(6, '0');
    if (!await repository.issue(email, key, nonce, codeMac(email, nonce, code))) return;
    setImmediate(async () => {
        try {
            await send(email, 'SIGNUP', code);
        } catch {
            console.error('Signup email delivery failed');
            try { await repository.invalidate(key, nonce); }
            catch { console.error('Signup code invalidation failed'); }
        }
    });
};

exports.verify = async (email, code) => {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new AppError('INVALID_EMAIL_CODE');
    const signupToken = issueToken();
    const matched = await repository.verify(emailKey(email),
        row => timingSafeEqual(row.code_mac, codeMac(email, row.nonce, code)), hashToken(signupToken));
    if (!matched) throw new AppError('INVALID_EMAIL_CODE');
    return { signupToken, expiresInSeconds: 900 };
};

exports.register = ({ signupToken, password, ...owner }) => {
    if (owner.businessTypeCode !== 'GLASS_HARDWARE') throw new AppError('BUSINESS_TYPE_UNAVAILABLE');
    const businessCode = 'BG-' + randomBytes(10).toString('hex').toUpperCase();
    return repository.register(owner, emailKey(owner.email), hashToken(signupToken),
        businessCode, () => hashPassword(password), policy);
};
