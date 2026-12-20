// Generate local layout examples only. No database records or real contact details.
const fs = require('node:fs/promises');
const path = require('node:path');
const { render } = require('../src/modules/billing/invoice.print');
const pdf = require('../src/modules/billing/invoice.pdf');
const document = require('../src/modules/billing/invoice.document');
const { calculate } = require('../src/modules/purchase/purchase.calculate');

function sample() {
    const seller = { name: 'Kumaran Frame Glass House & Aluminium', stateCode: '33',
        address: 'Gobichettipalayam, Erode', state: 'Tamil Nadu', declaration: 'SAMPLE ONLY · Not for payment' };
    const buyer = { name: 'Sample customer', city: 'Gobichettipalayam', state: 'Tamil Nadu', stateCode: '33' };
    const input = { invoiceNumber: 'SAMPLE-50', invoiceDate: '2026-10-02', taxMode: 'EXCLUSIVE',
        details: { placeOfSupply: 'Tamil Nadu', supplyStateCode: '33', roundToRupee: true },
        charges: 0n, paid: 0n, items: [440n, 230n, 90n, 110n].map((rate, i) => ({
            productId: String(i + 1), quantity: 4000000n, price: rate * 10000n, rate: 180000n, discount: 0n
        })) };
    const { header, items } = calculate(input);
    const descriptions = ['Cheran 25″ Panel', 'Cheran A-Section Set', 'Cheran 7′ Frame', 'Cheran 9′ 6″ Frame'];
    items.forEach((line, i) => Object.assign(line, {
        product_name: descriptions[i], hsn_code: '39252000', unit_code: i === 1 ? 'SET' : 'PCS'
    }));
    return document(input, header, items, seller, buyer);
}

module.exports = sample;

async function main() {
    const directory = path.join(__dirname, '..', 'samples');
    await fs.mkdir(directory, { recursive: true });
    for (const size of ['A4', 'A5', '58MM', '80MM']) {
        const output = await pdf(render(sample(), size));
        const name = 'Kumaran-' + size + '.pdf';
        await fs.writeFile(path.join(directory, name), output);
        console.log(name, output.length, 'bytes');
    }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
