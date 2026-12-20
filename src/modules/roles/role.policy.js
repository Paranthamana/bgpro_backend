// These operations are reserved for the owner, regardless of the role name.
const reserved = new Set([
    'business.update', 'branches.create', 'branches.deactivate',
    'roles.create', 'roles.update', 'roles.deactivate', 'roles.assign', 'permissions.assign',
    'subscriptions.view', 'subscriptions.renew'
]);

exports.delegable = code => !reserved.has(code);

const cashier = [
    'billing.view', 'billing.create', 'billing.print', 'billing.hold', 'billing.resume',
    'billing.discount_limited', 'products.view', 'categories.view', 'units.view', 'customers.view',
    'customers.create', 'reports.view_own'
];

exports.defaults = [
    {
        code: 'MANAGER', name: 'Manager',
        permissions: [
            'dashboard.view', 'branches.view', 'business.view', 'employees.view',
            'products.view', 'products.create', 'products.update', 'products.view_purchase_price',
            'categories.view', 'categories.create', 'categories.update',
            'units.view', 'units.create', 'units.update',
            'billing.view', 'billing.create', 'billing.hold', 'billing.resume', 'billing.print',
            'billing.cancel', 'billing.discount', 'purchases.view', 'purchases.create',
            'purchases.update', 'purchases.receive', 'inventory.view', 'inventory.adjust',
            'inventory.transfer', 'customers.view', 'customers.create', 'customers.update',
            'suppliers.view', 'suppliers.create', 'suppliers.update', 'sales_returns.view',
            'sales_returns.create', 'purchase_returns.view', 'purchase_returns.create', 'reports.view'
        ]
    },
    { code: 'CASHIER', name: 'Cashier', permissions: cashier },
    {
        code: 'ACCOUNTANT', name: 'Accountant',
        permissions: [
            'accounts.view', 'accounts.post', 'accounts.reverse', 'expenses.view', 'expenses.create',
            'expenses.update', 'billing.view', 'purchases.view', 'products.view', 'units.view',
            'products.view_purchase_price', 'customers.view', 'suppliers.view',
            'reports.view', 'reports.view_profit', 'reports.export'
        ]
    }
];
