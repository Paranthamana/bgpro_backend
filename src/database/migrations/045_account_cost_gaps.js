// Zero and unknown costs are different. Retain the original exception for reconciliation.
exports.up = knex => knex.raw(`
    CREATE TABLE account_cost_gaps (
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        business_date DATE NOT NULL,
        event_key VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
        product_id BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (business_id, branch_id, event_key, product_id),
        INDEX (business_id, branch_id, business_date),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);
exports.down = async knex => {
    if (await knex('account_cost_gaps').first('event_key')) throw new Error('Cannot delete cost exceptions');
    await knex.schema.dropTable('account_cost_gaps');
};
