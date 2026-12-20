exports.up = knex => knex.raw(`
    CREATE TABLE business_audit_logs (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED,
        actor_id BIGINT UNSIGNED NOT NULL,
        action VARCHAR(64) NOT NULL,
        entity VARCHAR(32) NOT NULL,
        entity_id BIGINT UNSIGNED NOT NULL,
        details JSON NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX (business_id, id),
        INDEX (business_id, branch_id, id),
        INDEX (business_id, entity, entity_id, id),
        INDEX (business_id, actor_id, id),
        INDEX (business_id, created_at),
        FOREIGN KEY (business_id, actor_id) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('business_audit_logs').first('id')) throw new Error('Cannot remove audit history');
    await knex.schema.dropTable('business_audit_logs');
};
