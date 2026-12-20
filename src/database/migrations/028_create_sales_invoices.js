exports.up = knex => knex.raw(`
    CREATE TABLE sales_invoices (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        customer_id BIGINT UNSIGNED NOT NULL,
        created_by BIGINT UNSIGNED NOT NULL,
        invoice_number VARCHAR(100) NOT NULL,
        invoice_date DATE NOT NULL,
        financial_year SMALLINT GENERATED ALWAYS AS
            (YEAR(invoice_date) - IF(MONTH(invoice_date) < 4, 1, 0)) STORED,
        taxable_amount DECIMAL(19,4) NOT NULL,
        gst_amount DECIMAL(19,4) NOT NULL,
        round_off DECIMAL(6,4) NOT NULL,
        total DECIMAL(19,4) NOT NULL,
        document JSON NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        CHECK (taxable_amount >= 0 AND gst_amount >= 0 AND total > 0),
        CHECK (total = taxable_amount + gst_amount + round_off),
        UNIQUE (business_id, financial_year, invoice_number),
        UNIQUE (business_id, id),
        INDEX (business_id, branch_id, invoice_date, id),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, customer_id) REFERENCES customers(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('sales_invoices').first('id')) throw new Error('Cannot remove stored sales invoices');
    await knex.schema.dropTable('sales_invoices');
};
