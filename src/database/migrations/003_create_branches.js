exports.up = (knex) => knex.raw(`
    CREATE TABLE branches (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_code VARCHAR(30) NOT NULL,
        branch_name VARCHAR(150) NOT NULL,
        mobile VARCHAR(20),
        address TEXT,
        city VARCHAR(100),
        state VARCHAR(100),
        postal_code VARCHAR(15),
        gstin VARCHAR(15),
        is_main_branch BOOLEAN NOT NULL DEFAULT FALSE CHECK (is_main_branch IN (0, 1)),
        main_business_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(is_main_branch, business_id, NULL)) STORED UNIQUE,
        status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
        UNIQUE (business_id, branch_code),
        UNIQUE (business_id, id),
        INDEX (business_id, status),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('branches');
