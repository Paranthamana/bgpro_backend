// Prospective owners have no user or tenant ID yet. Never persist their raw credentials here.
exports.up = knex => knex.raw(`
    CREATE TABLE signup_challenges (
        email_key BINARY(32) PRIMARY KEY,
        nonce BINARY(16) NOT NULL,
        code_mac BINARY(32),
        token_hash BINARY(32),
        issued_at DATETIME(3) NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        failures TINYINT UNSIGNED NOT NULL DEFAULT 0,
        window_start DATETIME(3) NOT NULL,
        sends TINYINT UNSIGNED NOT NULL,
        CHECK (code_mac IS NULL OR token_hash IS NULL),
        INDEX (expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`);

exports.down = knex => knex.schema.dropTable('signup_challenges');
