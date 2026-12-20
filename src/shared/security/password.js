const { argon2, randomBytes, timingSafeEqual } = require('node:crypto');
const derive = require('node:util').promisify(argon2);
const prefix = '$argon2id$v=19$m=65536,t=3,p=1$';
const encode = buffer => buffer.toString('base64').replace(/=+$/, '');

function digest(message, nonce) {
    return derive('argon2id', { message, nonce, memory: 65536, passes: 3, parallelism: 1, tagLength: 32 });
}

async function hashPassword(password) {
    const salt = randomBytes(16);
    return prefix + encode(salt) + '$' + encode(await digest(password, salt));
}

async function verifyPassword(password, encoded) {
    // Never accept work factors supplied by a database row. Do comparable work for missing accounts.
    const parts = typeof encoded === 'string' && encoded.startsWith(prefix)
        ? encoded.slice(prefix.length).split('$') : [];
    const salt = Buffer.from(parts[0] || '', 'base64');
    const expected = Buffer.from(parts[1] || '', 'base64');
    const valid = parts.length === 2 && salt.length === 16 && expected.length === 32
        && encode(salt) === parts[0] && encode(expected) === parts[1];
    const actual = await digest(password, valid ? salt : Buffer.alloc(16));
    return valid && timingSafeEqual(actual, expected);
}

module.exports = { hashPassword, verifyPassword };
