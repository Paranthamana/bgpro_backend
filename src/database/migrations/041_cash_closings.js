exports.up = knex => knex.raw(`
    CREATE TABLE cash_closings (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        business_date DATE NOT NULL,
        request_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
        expected DECIMAL(38,4) NOT NULL,
        counted DECIMAL(38,4) NOT NULL CHECK (counted >= 0),
        difference DECIMAL(38,4) GENERATED ALWAYS AS (counted - expected) STORED,
        closed_by BIGINT UNSIGNED NOT NULL,
        closed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        reopened_by BIGINT UNSIGNED,
        reopened_at DATETIME(3),
        reopen_reason VARCHAR(500),
        active_date DATE GENERATED ALWAYS AS (IF(reopened_at IS NULL, business_date, NULL)) STORED,
        UNIQUE (business_id, branch_id, request_id),
        UNIQUE (business_id, branch_id, active_date),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, closed_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, reopened_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('cash_closings').first('id')) throw new Error('Cannot delete closing history');
    await knex.schema.dropTable('cash_closings');
};
