exports.up = (knex) => knex.raw(`
    CREATE TABLE roles (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        code VARCHAR(50) NOT NULL,
        name VARCHAR(100) NOT NULL,
        description TEXT,
        is_system BOOLEAN NOT NULL DEFAULT FALSE CHECK (is_system IN (0, 1)),
        is_active BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_active IN (0, 1)),
        UNIQUE (business_id, code),
        UNIQUE (business_id, id),
        INDEX (business_id, is_active),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('roles');
