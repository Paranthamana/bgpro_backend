exports.up = (knex) => knex.raw(`
    CREATE TABLE users (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED,
        full_name VARCHAR(150) NOT NULL,
        email VARCHAR(254) UNIQUE,
        mobile VARCHAR(20) UNIQUE,
        password_hash VARCHAR(255),
        is_owner BOOLEAN NOT NULL DEFAULT FALSE CHECK (is_owner IN (0, 1)),
        owner_business_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(is_owner, business_id, NULL)) STORED UNIQUE,
        email_verified_at DATETIME(3),
        mobile_verified_at DATETIME(3),
        preferred_language VARCHAR(10) NOT NULL DEFAULT 'en',
        last_login_at DATETIME(3),
        status ENUM('ACTIVE', 'INACTIVE', 'LOCKED') NOT NULL DEFAULT 'ACTIVE',
        CHECK (NULLIF(TRIM(email), '') IS NOT NULL OR NULLIF(TRIM(mobile), '') IS NOT NULL),
        UNIQUE (business_id, id),
        INDEX (business_id, status),
        INDEX (business_id, branch_id),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('users');
