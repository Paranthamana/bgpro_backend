const actionsByModule = {
    dashboard: ['view'],
    business: ['view', 'update'],
    branches: ['view', 'create', 'update', 'deactivate'],
    users: ['view', 'create', 'update', 'deactivate'],
    employees: ['view', 'create', 'update', 'deactivate'],
    roles: ['view', 'create', 'update', 'deactivate', 'assign'],
    permissions: ['view', 'assign'],
    products: ['view', 'create', 'update', 'deactivate', 'view_purchase_price'],
    categories: ['view', 'create', 'update', 'deactivate'],
    units: ['view', 'create', 'update', 'deactivate'],
    billing: ['view', 'create', 'hold', 'resume', 'cancel', 'print', 'discount', 'discount_limited'],
    purchases: ['view', 'create', 'update', 'receive', 'cancel'],
    inventory: ['view', 'adjust', 'transfer'],
    customers: ['view', 'create', 'update', 'deactivate'],
    suppliers: ['view', 'create', 'update', 'deactivate'],
    sales_returns: ['view', 'create', 'approve', 'cancel'],
    purchase_returns: ['view', 'create', 'approve', 'cancel'],
    accounts: ['view', 'post', 'reverse'],
    expenses: ['view', 'create', 'update', 'approve', 'cancel'],
    reports: ['view', 'export', 'view_own', 'view_profit'],
    subscriptions: ['view', 'renew'],
    settings: ['view', 'update'],
    audit_logs: ['view', 'export']
};

const labels = {
    'products.view_purchase_price': 'View purchase prices',
    'billing.discount': 'Apply discounts',
    'billing.discount_limited': 'Apply discounts within the configured limit',
    'reports.view_own': 'View own sales reports',
    'reports.view_profit': 'View profit'
};

const rows = Object.entries(actionsByModule).flatMap(([module, actions]) =>
    actions.map((action) => ({
        code: `${module}.${action}`,
        module,
        name: labels[`${module}.${action}`] ||
            `${action[0].toUpperCase()}${action.slice(1)} ${module.replaceAll('_', ' ')}`,
        is_active: true
    }))
);

// Preserve any subsequent administrative deactivation on reruns.
exports.seed = (knex) => knex('permissions')
    .insert(rows)
    .onConflict('code')
    .merge(['module', 'name']);
