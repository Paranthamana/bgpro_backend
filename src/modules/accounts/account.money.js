function scaled(value, digits = 4) {
    const [whole, fraction = ''] = String(value).split('.');
    return BigInt(whole + fraction.padEnd(digits, '0'));
}

function fixed(n) {
    const digits = (n < 0n ? -n : n).toString().padStart(5, '0');
    return (n < 0n ? '-' : '') + digits.slice(0, -4) + '.' + digits.slice(-4);
}

const round = (n, d) => (2n * n + d) / (2n * d);
module.exports = { scaled, fixed, round };
