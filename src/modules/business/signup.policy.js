// Only explicitly reviewed catalogue codes are included. New grants require review.
exports.ownerPermissions = [
    'products.view_purchase_price', 'billing.discount', 'billing.discount_limited',
    'reports.view_own', 'reports.view_profit',
    'dashboard.view',
    'business.view', 'business.update',
    'branches.view', 'branches.create', 'branches.update', 'branches.deactivate',
    'users.view', 'users.create', 'users.update', 'users.deactivate',
    'employees.view', 'employees.create', 'employees.update', 'employees.deactivate',
    'roles.view', 'roles.create', 'roles.update', 'roles.deactivate', 'roles.assign',
    'permissions.view', 'permissions.assign',
    'products.view', 'products.create', 'products.update', 'products.deactivate',
    'categories.view', 'categories.create', 'categories.update', 'categories.deactivate',
    'units.view', 'units.create', 'units.update', 'units.deactivate',
    'billing.view', 'billing.create', 'billing.hold', 'billing.resume', 'billing.cancel', 'billing.print',
    'purchases.view', 'purchases.create', 'purchases.update', 'purchases.receive', 'purchases.cancel',
    'inventory.view', 'inventory.adjust', 'inventory.transfer',
    'customers.view', 'customers.create', 'customers.update', 'customers.deactivate',
    'suppliers.view', 'suppliers.create', 'suppliers.update', 'suppliers.deactivate',
    'sales_returns.view', 'sales_returns.create', 'sales_returns.approve', 'sales_returns.cancel',
    'purchase_returns.view', 'purchase_returns.create', 'purchase_returns.approve', 'purchase_returns.cancel',
    'accounts.view', 'accounts.post', 'accounts.reverse',
    'expenses.view', 'expenses.create', 'expenses.update', 'expenses.approve', 'expenses.cancel',
    'reports.view', 'reports.export',
    'subscriptions.view', 'subscriptions.renew',
    'settings.view', 'settings.update',
    'audit_logs.view', 'audit_logs.export'
];

exports.glassTrialFeatures = [
    'DASHBOARD', 'BILLING', 'PURCHASE', 'INVENTORY',
    'PRODUCT_MASTER', 'CUSTOMERS', 'SUPPLIERS', 'ACCOUNTS',
    'REPORTS', 'EMPLOYEES', 'MULTI_BRANCH', 'GST_BILLING',
    'NON_GST_BILLING', 'HOLD_BILLING', 'CREDIT_SALES', 'SPLIT_PAYMENT',
    'SALES_RETURNS', 'PURCHASE_RETURNS', 'BARCODE_BILLING', 'MEASUREMENT_BILLING',
    'GLASS_CALCULATION', 'ALUMINIUM_CALCULATION'
];
