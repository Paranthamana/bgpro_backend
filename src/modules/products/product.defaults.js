// Installed during onboarding only. Each business owns and can edit its own catalogue.
const categories = ['Glass', 'Mirror', 'Hardware', 'Aluminium', 'Accessories'];
const units = [
    ['PCS', 'Pieces', 'COUNT'], ['SQFT', 'Square Feet', 'AREA'],
    ['SQM', 'Square Meter', 'AREA'], ['RFT', 'Running Feet', 'LENGTH'],
    ['FT', 'Feet', 'LENGTH'], ['IN', 'Inches', 'LENGTH'],
    ['MM', 'Millimeter', 'LENGTH'], ['MTR', 'Meter', 'LENGTH'],
    ['KG', 'Kilogram', 'WEIGHT'], ['BOX', 'Box', 'COUNT'],
    ['SET', 'Set', 'COUNT'], ['PAIR', 'Pair', 'COUNT']
];

module.exports = { categories, units };
