exports.up = knex => knex.raw(`
    CREATE TABLE super_admin_sessions (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        admin_id BIGINT UNSIGNED NOT NULL,
        token_hash BINARY(32) NOT NULL UNIQUE,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        expires_at DATETIME(3) NOT NULL,
        revoked_at DATETIME(3),
        active_admin_id BIGINT UNSIGNED GENERATED ALWAYS AS
            (IF(revoked_at IS NULL, admin_id, NULL)) STORED UNIQUE,
        INDEX (admin_id, revoked_at),
        FOREIGN KEY (admin_id) REFERENCES super_admins(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`);
exports.down = knex => knex.schema.dropTable('super_admin_sessions');
