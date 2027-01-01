const rows = [
    { code: 'DASHBOARD', name: 'Dashboard', is_active: true },
    { code: 'BILLING', name: 'Billing and POS', is_active: true },
    { code: 'PURCHASE', name: 'Purchase management', is_active: true },
    { code: 'INVENTORY', name: 'Inventory management', is_active: true },
    { code: 'PRODUCT_MASTER', name: 'Product master', is_active: true },
    { code: 'CUSTOMERS', name: 'Customer management', is_active: true },
    { code: 'SUPPLIERS', name: 'Supplier management', is_active: true },
    { code: 'ACCOUNTS', name: 'Accounts', is_active: true },
    { code: 'REPORTS', name: 'Reports', is_active: true },
    { code: 'EMPLOYEES', name: 'Employee management', is_active: true },
    // Available to administrators, but not granted by the signup policy.
    { code: 'BRANCH_CREATION', name: 'Add branch', is_active: true },
    { code: 'MULTI_BRANCH', name: 'Multiple branches', is_active: true },
    { code: 'GST_BILLING', name: 'GST billing', is_active: true },
    { code: 'NON_GST_BILLING', name: 'Non-GST billing', is_active: true },
    { code: 'HOLD_BILLING', name: 'Hold and resume billing', is_active: true },
    { code: 'CREDIT_SALES', name: 'Credit sales', is_active: true },
    { code: 'SPLIT_PAYMENT', name: 'Split payment', is_active: true },
    { code: 'SALES_RETURNS', name: 'Sales returns', is_active: true },
    { code: 'PURCHASE_RETURNS', name: 'Purchase returns', is_active: true },
    { code: 'BARCODE_BILLING', name: 'Barcode billing', is_active: true },
    { code: 'MEASUREMENT_BILLING', name: 'Measurement billing', is_active: true },
    { code: 'GLASS_CALCULATION', name: 'Glass calculation', is_active: true },
    { code: 'ALUMINIUM_CALCULATION', name: 'Aluminium calculation', is_active: true },
    { code: 'BATCH_TRACKING', name: 'Batch tracking', is_active: false },
    { code: 'EXPIRY_TRACKING', name: 'Expiry tracking', is_active: false },
    { code: 'OFFLINE_SYNC', name: 'Offline synchronization', is_active: false }
];

// One atomic InnoDB statement. Only catalogue fields are maintained here.
exports.seed = (knex) => knex('features')
    .insert(rows)
    .onConflict('code')
    .merge(['name', 'is_active']);
