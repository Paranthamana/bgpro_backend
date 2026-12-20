exports.up = knex => knex.raw(`
    CREATE TABLE email_challenges (
        business_id BIGINT UNSIGNED NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        purpose ENUM('LOGIN', 'RESET') NOT NULL,
        nonce BINARY(16) NOT NULL,
        code_mac BINARY(32) NOT NULL,
        issued_at DATETIME(3) NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        consumed_at DATETIME(3),
        failures TINYINT UNSIGNED NOT NULL DEFAULT 0,
        window_start DATETIME(3) NOT NULL,
        sends TINYINT UNSIGNED NOT NULL,
        PRIMARY KEY (business_id, user_id, purpose),
        FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id),
        CHECK (expires_at > issued_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`);

exports.down = knex => knex.schema.dropTable('email_challenges');
