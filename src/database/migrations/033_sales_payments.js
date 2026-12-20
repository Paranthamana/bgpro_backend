exports.up = knex => knex.raw(`
    CREATE TABLE sales_payments (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        invoice_id BIGINT UNSIGNED NOT NULL,
        kind ENUM('CHECKOUT','COLLECTION') NOT NULL,
        request_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
        method ENUM('CASH','UPI','CARD') NOT NULL,
        amount DECIMAL(19,4) NOT NULL CHECK (amount > 0),
        created_by BIGINT UNSIGNED NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE (business_id, invoice_id, kind, request_id, method),
        FOREIGN KEY (business_id, invoice_id) REFERENCES sales_invoices(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('sales_payments').first('id')) throw new Error('Cannot remove recorded payments');
    await knex.schema.dropTable('sales_payments');
};
