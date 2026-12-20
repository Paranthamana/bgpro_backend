const trade = ['documents', 'gross', 'returned', 'net'];
const stock = ['productId', 'productCode', 'name', 'active', 'unitCode', 'dimension', 'minimumStock', 'quantity', 'lowStock'];
const dues = ['partyId', 'name', 'outstanding'];
const columns = {
    sales: ['period', ...trade], purchases: ['period', ...trade], employees: ['employeeId', 'employeeName', ...trade],
    gst: ['period', 'outputGst', 'inputGst', 'difference'], dashboard: ['kind', ...trade],
    stock, 'low-stock': stock, 'supplier-outstanding': dues, 'customer-outstanding': dues,
    'profit-loss': ['netSales', 'recordedCostOfSales', 'expenses', 'otherIncome', 'rounding', 'stockVariance',
        'invoicesMissingCost', 'eventsMissingCost', 'grossProfit', 'netProfit']
};

function cell(value) {
    let text = String(value ?? '');
    if (/^\s*[=+@-]/.test(text) && !/^-\d+(\.\d+)?$/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
}

module.exports = (type, data) => {
    const keys = columns[type];
    const rows = type === 'dashboard' ? ['sales', 'purchases'].map(kind => ({ kind, ...data[kind] })) : data.items || [data];
    return '\uFEFF' + [keys.join(','), ...rows.map(row => keys.map(key => cell(row[key])).join(','))].join('\r\n') + '\r\n';
};
