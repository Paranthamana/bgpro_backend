const fs = require('node:fs');
const path = require('node:path');
const AppError = require('../../shared/errors/app.error');
const css = fs.readFileSync(path.join(__dirname, 'invoice.print.css'), 'utf8');
const formats = {
    A4: [210, 297, 10], A5: [148, 210, 6], '58MM': [58, 250, 4], '80MM': [80, 280, 4]
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const join = values => values.filter(Boolean).map(escape).join(', ');
const field = (label, value) => value ? '<div>' + label + ' ' + escape(value) + '</div>' : '';
const compact = value => String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const money = value => {
    const [whole, fraction = ''] = compact(value).split('.');
    return escape(whole + '.' + fraction.padEnd(2, '0'));
};
const nonzero = n => /[1-9]/.test(n || '');
const pair = (label, value, cls = '') => '<div class="pair ' + cls + '"><span>' + label +
    '</span><b>' + money(value) + '</b></div>';
const address = p => join([p.address, p.city, p.postalCode, p.state, p.stateCode]);
function party(label, p) {
    return '<section><label>' + label + '</label><strong>' + escape(p.name) + '</strong><div>' +
        address(p) + '</div>' + field('GSTIN', p.gstin) + field('Mobile', p.mobile) + '</section>';
}
function line(row, roll) {
    const unit = row.unitCode === 'PCS' ? 'Nos' : row.unitCode;
    const qty = escape(compact(row.quantity)) + ' ' + escape(unit);
    const description = escape(row.description);
    const hsn = escape(row.hsnCode || '–');
    const detail = '<small>GST ' + escape(compact(row.gstPercent)) + '%' +
        (nonzero(row.discount) ? ' · Discount ' + money(row.discount) : '') + '</small>';
    const n = escape(row.serialNumber);
    if (roll) return '<div class="item"><b>' + n + '. ' + description + '</b><small>HSN ' + hsn + '</small>' +
        detail + pair(qty + ' × ' + money(row.unitPrice), row.taxableAmount) + '</div>';
    return '<tr><td>' + n + '</td><td>' + description + detail + '</td><td>' + hsn + '</td><td>' +
        qty + '</td><td>' + money(row.unitPrice) + '</td><td>' + money(row.taxableAmount) + '</td></tr>';
}
function taxes(rows) {
    const component = (row, key) => nonzero(row[key]) ?
        escape(compact(row[key + 'Percent'])) + '%<br>' + money(row[key]) : '–';
    return '<table><thead><tr><th>HSN / SAC</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>IGST</th><th>GST</th></tr></thead><tbody>' +
        rows.map(r => '<tr><td>' + escape(r.hsnCode || '–') + '</td><td>' + money(r.taxableAmount) +
            '</td><td>' + component(r, 'cgst') + '</td><td>' + component(r, 'sgst') + '</td><td>' +
            component(r, 'igst') + '</td><td>' + money(r.gstAmount) + '</td></tr>').join('') + '</tbody></table>';
}

exports.render = (doc, format = 'A4') => {
    if (typeof format !== 'string' || !Object.hasOwn(formats, format.toUpperCase())) {
        throw new AppError('INVALID_PRINT_FORMAT');
    }
    const [width, height, margin] = formats[format.toUpperCase()];
    const roll = width < 100;
    const seller = doc.seller;
    const cls = roll ? (width === 58 ? 'roll narrow' : 'roll') : (width === 148 ? 'a5' : '');
    const items = doc.items.map(row => line(row, roll)).join('');
    const table = roll ? items : '<table class="lines"><thead><tr><th>No.</th><th>Particulars</th><th>HSN</th>' +
        '<th>Quantity</th><th>Rate' + (doc.taxMode === 'INCLUSIVE' ? ' incl.' : '') +
        '</th><th>Taxable</th></tr></thead><tbody>' + items + '</tbody></table>';
    const tax = doc.taxMode !== 'NON_GST';
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
        '<title>Invoice ' + escape(doc.invoiceNumber) + '</title><style>' + css +
        '@page{size:' + width + 'mm ' + height + 'mm;margin:' + margin + 'mm}body{max-width:' +
        (width - margin * 2) + 'mm}</style></head><body class="' + cls + '"><header>' +
        field('GSTIN', seller.gstin) + '<h1>' + escape(seller.name) + '</h1><div>' + address(seller) +
        '</div>' + join([seller.mobile, seller.alternateMobile, seller.email]) + '</header><h2>' +
        (tax ? 'TAX INVOICE' : 'INVOICE') + '</h2><div class="meta"><section><label>Invoice No.</label><strong>' +
        escape(doc.invoiceNumber) + '</strong>' + field('Date', doc.invoiceDate) +
        '</section><section>' + field('Place of supply', doc.placeOfSupply) + field('State code', doc.supplyStateCode) +
        field('Supply', [doc.supplyDate, doc.supplyTime].filter(Boolean).join(' ')) +
        field('Vehicle', doc.vehicleNumber) + '</section></div><div class="parties">' +
        party('Bill to', doc.billTo) + party('Ship to', doc.shipTo) + '</div>' + table +
        (tax && !roll ? taxes(doc.taxSummary) : '') +
        '<div class="closing"><section><label>Amount in words</label><strong>' + escape(doc.amountInWords) +
        '</strong>' + (tax ? '<p>Tax in words<br>' + escape(doc.taxInWords) + '</p>' : '') +
        field('Terms', doc.paymentTerms) + '</section><section>' +
        (nonzero(doc.discount) ? pair('Subtotal', doc.subtotal) + pair('Discount', doc.discount) : '') +
        pair('Before tax', doc.taxableAmount) +
        (tax ? (nonzero(doc.igst) ? pair('IGST', doc.igst) : pair('CGST', doc.cgst) + pair('SGST', doc.sgst)) +
            pair('Total GST', doc.gstAmount) : '') +
        (nonzero(doc.additionalCharges) ? pair('Charges', doc.additionalCharges) : '') +
        pair('Round-off', doc.roundOff) + pair('Total INR', doc.total, 'total') + '</section></div>' +
        '<footer><section>' + escape(seller.declaration || 'Computer-generated invoice') +
        '</section><section class="signature">For ' + escape(seller.name) + '<small>' +
        escape(seller.signatory || 'Authorised signatory') + '</small></section></footer>' +
        '<div class="note">Invoice copy · ' + escape(doc.invoiceNumber) + '</div></body></html>';
    return { html, width, height, margin, roll };
};
