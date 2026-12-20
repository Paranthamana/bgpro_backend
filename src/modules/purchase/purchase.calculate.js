const AppError = require('../../shared/errors/app.error');

function fixed(value, digits = 4) {
    if (value < 0n || value >= 10n ** 19n) throw new AppError('INVALID_PURCHASE');
    const str = value.toString().padStart(digits + 1, '0');
    return str.slice(0, -digits) + '.' + str.slice(-digits);
}

// All inputs are nonnegative. Round half up once per line at four decimal places.
const round = (n, d) => (n * 2n + d) / (2n * d);

function calculate(input) {
    const sums = { subtotal: 0n, discount: 0n, taxable_amount: 0n, gst_amount: 0n };
    const items = input.items.map(({ productId, price, quantity, discount, rate }) => {
        const subtotal = round(price * quantity, 1000000n);
        if (discount > subtotal) throw new AppError('INVALID_PURCHASE');
        const net = subtotal - discount;
        const inclusive = input.taxMode === 'INCLUSIVE';
        const tax = round(net * rate, 1000000n + (inclusive ? rate : 0n));
        const base = inclusive ? net - tax : net;
        sums.subtotal += subtotal;
        sums.discount += discount;
        sums.taxable_amount += base;
        sums.gst_amount += tax;
        return { product_id: productId, quantity: fixed(quantity, 6), unit_price: fixed(price),
            subtotal: fixed(subtotal), discount: fixed(discount), gst_percent: fixed(rate),
            taxable_amount: fixed(base), gst_amount: fixed(tax), total: fixed(base + tax) };
    });
    const exact = sums.taxable_amount + sums.gst_amount + input.charges;
    const total = input.details?.roundToRupee ? round(exact, 10000n) * 10000n : exact;
    if (!total || input.paid > total) throw new AppError('INVALID_PURCHASE');
    const header = { supplier_id: input.supplierId, invoice_number: input.invoiceNumber,
        invoice_date: input.invoiceDate, tax_mode: input.taxMode, additional_charges: fixed(input.charges),
        round_off: total < exact ? '-' + fixed(exact - total) : fixed(total - exact),
        total: fixed(total), paid_amount: fixed(input.paid) };
    for (const [key, value] of Object.entries(sums)) header[key] = fixed(value);
    return { header, items };
}

module.exports = { calculate, fixed };
