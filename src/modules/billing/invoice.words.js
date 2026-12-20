const small = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function words(n) {
    if (n < 20n) return small[n];
    if (n < 100n) return tens[n / 10n] + (n % 10n ? ' ' + small[n % 10n] : '');
    for (const [size, name] of [[10000000n, 'Crore'], [100000n, 'Lakh'], [1000n, 'Thousand'], [100n, 'Hundred']]) {
        if (n >= size) return words(n / size) + ' ' + name + (n % size ? ' ' + words(n % size) : '');
    }
}

module.exports = value => {
    const paise = (value + 50n) / 100n;
    return 'INR ' + words(paise / 100n) + (paise % 100n ? ' and ' + words(paise % 100n) + ' Paise' : '') + ' Only';
};
