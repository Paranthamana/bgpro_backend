exports.up = (knex) => knex.raw(`
    CREATE TABLE subscription_plans (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        code VARCHAR(50) NOT NULL UNIQUE,
        name VARCHAR(100) NOT NULL,
        billing_cycle ENUM('MONTHLY', 'YEARLY') NOT NULL,
        price DECIMAL(19,4) NOT NULL CHECK (price >= 0),
        currency_code CHAR(3) NOT NULL DEFAULT 'INR',
        trial_days SMALLINT UNSIGNED NOT NULL DEFAULT 7,
        max_branches INT UNSIGNED,
        max_users INT UNSIGNED,
        is_active BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_active IN (0, 1)),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('subscription_plans');
