exports.up = (knex) => knex.raw(`
    CREATE TABLE user_sessions (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        session_token_hash BINARY(32) NOT NULL UNIQUE,
        device_id VARCHAR(255),
        device_name VARCHAR(150),
        ip_address VARCHAR(45),
        user_agent TEXT,
        last_activity_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        expires_at DATETIME(3) NOT NULL,
        revoked_at DATETIME(3),
        active_user_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(revoked_at IS NULL, user_id, NULL)) STORED UNIQUE,
        INDEX (business_id, user_id, revoked_at),
        INDEX (expires_at),
        FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('user_sessions');
