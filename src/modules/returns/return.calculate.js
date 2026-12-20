const AppError = require('../../shared/errors/app.error');
const { fixed } = require('../purchase/purchase.calculate');
const value = str => BigInt(str.replace('.', ''));
const round = (n, d) => (2n * n + d) / (2n * d);

// Allocate the frozen payable total across lines, then across successive partial returns.
// Differences between cumulative rounded amounts guarantee exact reconciliation on full return.
exports.calculate = (source, requested, history) => {
    const prior = new Map();
    for (const item of history) prior.set(item.line, (prior.get(item.line) || 0n) + value(item.quantity));
    const gross = source.lines.reduce((n, line) => n + value(line.total), 0n);
    if (!gross) throw new AppError('RETURN_SOURCE_INVALID');
    let accumulated = 0n;
    let allocated = 0n;
    const shares = source.lines.map(line => {
        accumulated += value(line.total);
        const next = round(value(source.total) * accumulated, gross);
        const amount = next - allocated;
        allocated = next;
        return amount;
    });
    let total = 0n;
    const items = requested.map(({ line, quantity, damaged }) => {
        const original = source.lines[line - 1];
        if (!original || (original.dimension === 'COUNT' && value(quantity) % 1000000n)) {
            throw new AppError('INVALID_RETURN');
        }
        const qty = value(original.quantity);
        const before = prior.get(line) || 0n;
        const after = before + value(quantity);
        if (after > qty) throw new AppError('RETURN_LIMIT');
        const amount = round(shares[line - 1] * after, qty) - round(shares[line - 1] * before, qty);
        const portion = sum => round(value(sum) * after, qty) - round(value(sum) * before, qty);
        total += amount;
        return { line, quantity, damaged, productId: original.productId, description: original.description,
            taxableAmount: fixed(portion(original.taxableAmount || original.total)),
            gstAmount: fixed(portion(original.gstAmount || '0.0000')),
            unitCode: original.unitCode, amount: fixed(amount) };
    });
    const applied = total < value(source.balance) ? total : value(source.balance);
    return { items, amount: fixed(total), creditApplied: fixed(applied), refundAmount: fixed(total - applied) };
};
