exports.up = (knex) => knex.raw(`
    CREATE TABLE subscriptions (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        subscription_plan_id BIGINT UNSIGNED,
        status ENUM('TRIAL', 'ACTIVE', 'EXPIRED', 'CANCELLED', 'SUSPENDED') NOT NULL,
        current_business_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('TRIAL', 'ACTIVE'), business_id, NULL)) STORED UNIQUE,
        starts_at DATETIME(3) NOT NULL,
        ends_at DATETIME(3) NOT NULL,
        trial_ends_at DATETIME(3),
        cancelled_at DATETIME(3),
        amount DECIMAL(19,4) NOT NULL CHECK (amount >= 0),
        currency_code CHAR(3) NOT NULL DEFAULT 'INR',
        CHECK (ends_at > starts_at),
        CHECK (status <> 'ACTIVE' OR subscription_plan_id IS NOT NULL),
        INDEX (business_id, status, ends_at),
        INDEX (status, ends_at),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (subscription_plan_id) REFERENCES subscription_plans(id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('subscriptions');
