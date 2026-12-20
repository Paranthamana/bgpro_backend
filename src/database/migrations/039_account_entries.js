// A journal row always carries both sides of the same amount.
exports.up = knex => knex.raw(`
    CREATE TABLE account_entries (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        business_date DATE NOT NULL,
        event_key VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
        line_no INT UNSIGNED NOT NULL,
        debit VARCHAR(32) NOT NULL,
        credit VARCHAR(32) NOT NULL,
        amount DECIMAL(38,4) NOT NULL CHECK (amount > 0),
        customer_id BIGINT UNSIGNED,
        supplier_id BIGINT UNSIGNED,
        memo VARCHAR(500),
        created_by BIGINT UNSIGNED NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        CHECK (debit <> credit),
        CHECK (customer_id IS NULL OR supplier_id IS NULL),
        UNIQUE (business_id, branch_id, event_key, line_no),
        INDEX (business_id, branch_id, business_date, id),
        INDEX (business_id, customer_id, id),
        INDEX (business_id, supplier_id, id),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, customer_id) REFERENCES customers(business_id, id),
        FOREIGN KEY (business_id, supplier_id) REFERENCES suppliers(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('account_entries').first('id')) throw new Error('Cannot delete accounting history');
    await knex.schema.dropTable('account_entries');
};
