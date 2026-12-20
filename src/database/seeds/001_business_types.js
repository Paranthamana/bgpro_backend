const rows = [
    { code: 'GLASS_HARDWARE', name: 'Glass, Hardware & Aluminium', is_active: true },
    { code: 'HEALTHCARE', name: 'Healthcare / Medical Shop', is_active: false },
    { code: 'DEPARTMENTAL_STORE', name: 'Departmental Store', is_active: false }
];

// One atomic InnoDB statement. Only catalogue fields are maintained here.
exports.seed = (knex) => knex('business_types')
    .insert(rows)
    .onConflict('code')
    .merge(['name', 'is_active']);
