const service = require('./email.service');
const response = require('../../shared/responses/api.response');
const AppError = require('../../shared/errors/app.error');

function address(body) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(email)) {
        throw new AppError('INVALID_EMAIL_REQUEST');
    }
    return email;
}

exports.request = purpose => async (req, res) => {
    await service.request(address(req.body), purpose, req.context);
    return response.success(res, 'If eligible, you will receive an email code.', null, 202);
};

exports.verify = purpose => async (req, res) => {
    const email = address(req.body);
    const { code, newPassword } = req.body;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new AppError('INVALID_EMAIL_CODE');
    if (purpose === 'RESET' && (typeof newPassword !== 'string' ||
        [...newPassword].length < 12 || !newPassword.trim() || Buffer.byteLength(newPassword) > 1024)) {
        throw new AppError('INVALID_NEW_PASSWORD');
    }
    const result = await service.verify(email, purpose, code, newPassword, req.context);
    if (purpose === 'VERIFY_EMPLOYEE') return response.success(res, 'Employee email verified', result);
    return response.success(res, purpose === 'LOGIN' ? 'Login successful' : 'Password reset. Sign in again.', result);
};
