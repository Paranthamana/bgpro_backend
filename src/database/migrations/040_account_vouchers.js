exports.up = knex => knex.raw(`
    CREATE TABLE account_vouchers (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        request_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
        kind ENUM('OPENING','INCOME','EXPENSE','TRANSFER') NOT NULL,
        method ENUM('CASH','BANK','UPI','CARD') NOT NULL,
        destination ENUM('CASH','BANK','UPI','CARD'),
        amount DECIMAL(19,4) NOT NULL CHECK (amount > 0),
        category VARCHAR(100) NOT NULL,
        memo VARCHAR(500) NOT NULL,
        status ENUM('PENDING','POSTED','CANCELLED','REVERSED') NOT NULL,
        created_by BIGINT UNSIGNED NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        posted_by BIGINT UNSIGNED,
        posted_at DATETIME(3),
        voided_by BIGINT UNSIGNED,
        voided_at DATETIME(3),
        void_reason VARCHAR(500),
        CHECK ((kind = 'TRANSFER') = (destination IS NOT NULL)),
        CHECK (method <> destination),
        UNIQUE (business_id, branch_id, request_id),
        INDEX (business_id, branch_id, status, id),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, posted_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, voided_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('account_vouchers').first('id')) throw new Error('Cannot delete vouchers');
    await knex.schema.dropTable('account_vouchers');
};
