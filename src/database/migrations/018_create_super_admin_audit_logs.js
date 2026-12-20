exports.up = knex => knex.raw(`
    CREATE TABLE super_admin_audit_logs (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        admin_id BIGINT UNSIGNED NOT NULL,
        business_id BIGINT UNSIGNED,
        action VARCHAR(50) NOT NULL,
        details JSON NOT NULL,
        request_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX (admin_id, id),
        INDEX (business_id, id),
        FOREIGN KEY (admin_id) REFERENCES super_admins(id),
        FOREIGN KEY (business_id) REFERENCES businesses(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`);
exports.down = knex => knex.schema.dropTable('super_admin_audit_logs');
