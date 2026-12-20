const { randomBytes, createHash } = require('node:crypto');

exports.issueToken = () => randomBytes(32).toString('base64url');
exports.hashToken = token => createHash('sha256').update(token).digest();
