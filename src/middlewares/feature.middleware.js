const AppError = require('../shared/errors/app.error');
const { getContext } = require('../shared/context/tenant.context');

// Add implemented modules here only after their workflows are ready.
function createFeatureGuard(implemented) {
    const ready = new Set(implemented);
    return (code) => (req, res, next) => {
        const context = getContext(req);
        if (!ready.has(code) || !context.features.includes(code)) {
            throw new AppError('FEATURE_DISABLED');
        }
        next();
    };
}

module.exports = createFeatureGuard([
    'REPORTS', 'DASHBOARD',
    'MULTI_BRANCH', 'BRANCH_CREATION', 'EMPLOYEES', 'PRODUCT_MASTER', 'CUSTOMERS', 'SUPPLIERS',
    'MEASUREMENT_BILLING', 'GLASS_CALCULATION', 'ALUMINIUM_CALCULATION', 'PURCHASE', 'BILLING', 'INVENTORY',
    'HOLD_BILLING', 'SPLIT_PAYMENT', 'CREDIT_SALES', 'SALES_RETURNS', 'PURCHASE_RETURNS', 'ACCOUNTS'
]);
module.exports.createFeatureGuard = createFeatureGuard;
