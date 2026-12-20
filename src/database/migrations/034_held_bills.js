exports.up = knex => knex.raw(`
    CREATE TABLE held_bills (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        request_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
        cart JSON NOT NULL,
        status ENUM('HELD','COMPLETED','CANCELLED') NOT NULL DEFAULT 'HELD',
        invoice_id BIGINT UNSIGNED,
        created_by BIGINT UNSIGNED NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE (business_id, branch_id, request_id),
        UNIQUE (business_id, invoice_id),
        INDEX (business_id, branch_id, status, id),
        CHECK ((status = 'COMPLETED') = (invoice_id IS NOT NULL)),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, invoice_id) REFERENCES sales_invoices(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('held_bills').first('id')) throw new Error('Cannot remove recorded held bills');
    await knex.schema.dropTable('held_bills');
};
