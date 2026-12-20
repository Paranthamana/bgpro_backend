const nodemailer = require('nodemailer');
const AppError = require('../errors/app.error');

exports.createMailer = () => {
    const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASSWORD: pass, SMTP_FROM: from } = process.env;
    const port = Number(process.env.SMTP_PORT || 587);
    if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new AppError('EMAIL_UNAVAILABLE');
    }
    const transport = nodemailer.createTransport({
        host, port, secure: port === 465, requireTLS: true, auth: { user, pass },
        tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
        disableFileAccess: true, disableUrlAccess: true,
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
    });
    return (address, purpose, code) => {
        const action = { LOGIN: 'sign in', RESET: 'reset your password', SIGNUP: 'verify your email',
            VERIFY_EMPLOYEE: 'verify your employee email' }[purpose];
        return transport.sendMail({
            from, to: { address }, subject: 'BGPro ' + action + ' code',
            text: `Use ${code} to ${action} in BGPro. This code expires in 5 minutes. ` +
                'Do not share it. If you did not request it, ignore this email.'
        });
    };
};
