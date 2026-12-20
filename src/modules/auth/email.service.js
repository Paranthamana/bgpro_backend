const { randomBytes, randomInt, createHmac, timingSafeEqual } = require('node:crypto');
const repository = require('./email.repository');
const smtp = require('../../shared/email/smtp');
const { issueToken, hashToken } = require('../../shared/security/session-token');
const { hashPassword } = require('../../shared/security/password');
const AppError = require('../../shared/errors/app.error');

function secret() {
    const key = process.env.EMAIL_OTP_KEY;
    if (!/^[0-9a-f]{64}$/i.test(key || '')) throw new AppError('EMAIL_UNAVAILABLE');
    return Buffer.from(key, 'hex');
}

function mac(key, user, purpose, nonce, code) {
    return createHmac('sha256', key).update(nonce)
        .update(JSON.stringify([user.bid, user.uid, user.email, purpose, code])).digest();
}

exports.request = async (email, purpose, context) => {
    const key = secret();
    const send = smtp.createMailer();
    const message = await repository.withAccount(email, purpose, async (user, row, tx) => {
        if (row?.cooling || (row?.inWindow && row.sends >= 5)) return null;
        const nonce = randomBytes(16);
        const code = String(randomInt(1000000)).padStart(6, '0');
        await tx.save(nonce, mac(key, user, purpose, nonce, code));
        return { user, nonce, code };
    }, context);
    if (!message) return;

    // Keep SMTP latency and delivery failures out of the account-discovery response.
    const { user, nonce, code } = message;
    setImmediate(async () => {
        try {
            await send(user.email, purpose, code);
        } catch {
            console.error('BGPro email delivery failed');
            try { await repository.invalidate(user, purpose, nonce); }
            catch { console.error('BGPro email challenge invalidation failed'); }
        }
    });
};

exports.verify = async (email, purpose, code, password, context) => {
    const key = secret();
    const result = await repository.withAccount(email, purpose, async (user, row, tx) => {
        if (!row || row.consumed_at || row.expired || row.failures >= 5) return null;
        if (!timingSafeEqual(row.code_mac, mac(key, user, purpose, row.nonce, code))) {
            await tx.fail();
            return null;
        }
        if (purpose === 'VERIFY_EMPLOYEE') {
            await tx.verifyEmail();
            return { verified: true };
        }
        if (purpose === 'RESET') {
            await tx.reset(await hashPassword(password));
            return { reset: true };
        }
        const token = issueToken();
        await tx.login(hashToken(token));
        return { tokenType: 'Bearer', token };
    }, context);
    // Throw after the transaction commits so incorrect attempts remain counted.
    if (!result) throw new AppError('INVALID_EMAIL_CODE');
    return result;
};
