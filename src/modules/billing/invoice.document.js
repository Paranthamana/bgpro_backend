const { fixed } = require('../purchase/purchase.calculate');
const words = require('./invoice.words');
const AppError = require('../../shared/errors/app.error');

const money = value => BigInt(value.replace('.', ''));
const state = party => party.gstin?.slice(0, 2) || party.stateCode;

function split(tax, local) {
    const cgst = local ? (tax + 1n) / 2n : 0n;
    return { cgst: fixed(cgst), sgst: fixed(local ? tax - cgst : 0n),
        igst: fixed(local ? 0n : tax), gstAmount: fixed(tax) };
}

module.exports = (input, header, items, seller, buyer) => {
    const { shipTo, ...details } = input.details;
    const sellerCode = state(seller) || details.supplierStateCode;
    if ((input.taxMode !== 'NON_GST' && !sellerCode)
        || (details.supplierStateCode && details.supplierStateCode !== sellerCode)) {
        throw new AppError('INVALID_INVOICE');
    }
    const local = sellerCode === details.supplyStateCode;
    const groups = new Map();
    const lines = items.map((item, index) => {
        const hsnCode = item.hsn_code || null;
        const key = [hsnCode, item.gst_percent].join('/');
        if (!groups.has(key)) groups.set(key, { hsnCode, gstPercent: item.gst_percent, base: 0n, tax: 0n });
        const group = groups.get(key);
        group.base += money(item.taxable_amount);
        group.tax += money(item.gst_amount);
        return { serialNumber: index + 1, productId: item.product_id, description: item.product_name,
            hsnCode, quantity: item.quantity, unitCode: item.unit_code, unitPrice: item.unit_price,
            discount: item.discount, taxableAmount: item.taxable_amount, gstPercent: item.gst_percent,
            gstAmount: item.gst_amount, total: item.total };
    });
    let central = 0n;
    const taxSummary = Array.from(groups.values(), ({ hsnCode, gstPercent, base, tax }) => {
        const parts = split(tax, local);
        central += money(parts.cgst);
        const halfRate = fixed(money(gstPercent) * 5n, 5);
        return { hsnCode, gstPercent, taxableAmount: fixed(base), ...parts,
            cgstPercent: local ? halfRate : '0.00000', sgstPercent: local ? halfRate : '0.00000',
            igstPercent: local ? '0.0000' : gstPercent };
    });
    const tax = money(header.gst_amount);
    return {
        invoiceNumber: input.invoiceNumber, invoiceDate: input.invoiceDate, taxMode: input.taxMode,
        seller: { ...seller, stateCode: sellerCode || null },
        billTo: { ...buyer, stateCode: state(buyer) || null },
        shipTo: shipTo || { ...buyer, stateCode: state(buyer) || null }, ...details,
        items: lines, taxSummary, subtotal: header.subtotal, discount: header.discount,
        taxableAmount: header.taxable_amount, cgst: fixed(central), sgst: fixed(local ? tax - central : 0n),
        igst: fixed(local ? 0n : tax), gstAmount: header.gst_amount, additionalCharges: header.additional_charges,
        beforeRoundOff: fixed(money(header.total) - money(header.round_off)),
        roundOff: header.round_off, total: header.total, amountInWords: words(money(header.total)),
        taxInWords: words(tax)
    };
};
