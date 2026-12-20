// Cost snapshots are private and never embedded in customer invoice documents.
exports.up = knex => knex.raw(`
    CREATE TABLE sale_costs (
        business_id BIGINT UNSIGNED NOT NULL,
        invoice_id BIGINT UNSIGNED NOT NULL,
        line_no INT UNSIGNED NOT NULL,
        product_id BIGINT UNSIGNED NOT NULL,
        unit_cost DECIMAL(19,4),
        cost DECIMAL(38,4),
        PRIMARY KEY (business_id, invoice_id, line_no),
        FOREIGN KEY (business_id, invoice_id) REFERENCES sales_invoices(business_id, id),
        FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);
exports.down = async knex => {
    if (await knex('sale_costs').first('line_no')) throw new Error('Cannot delete sales cost history');
    await knex.schema.dropTable('sale_costs');
};
