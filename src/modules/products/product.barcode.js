// Business-local Code 128 payload. Called under the product number allocation lock.
module.exports = async function allocateBarcode(productNumber, exists) {
    const base = 'BGP' + String(productNumber).padStart(8, '0');
    let candidate = base;
    // Imported supplier barcodes may already occupy this number.
    for (let suffix = 1; await exists(candidate); suffix++) {
        candidate = base + '-' + suffix;
    }
    return candidate;
};
