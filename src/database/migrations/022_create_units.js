exports.up = knex => knex.raw(`
    CREATE TABLE units (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        code VARCHAR(20) NOT NULL,
        name VARCHAR(80) NOT NULL,
        dimension ENUM('COUNT','LENGTH','AREA','WEIGHT') NOT NULL,
        UNIQUE (business_id, code),
        UNIQUE (business_id, name),
        is_active BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_active IN (0, 1)),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE (business_id, id),
        INDEX (business_id, is_active, name),
        FOREIGN KEY (business_id) REFERENCES businesses(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = knex => knex.schema.dropTable('units');
