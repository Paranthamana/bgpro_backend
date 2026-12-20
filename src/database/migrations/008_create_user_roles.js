exports.up = (knex) => knex.raw(`
    CREATE TABLE user_roles (
        business_id BIGINT UNSIGNED NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        role_id BIGINT UNSIGNED NOT NULL,
        PRIMARY KEY (business_id, user_id, role_id),
        INDEX (business_id, role_id),
        FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, role_id) REFERENCES roles(business_id, id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('user_roles');
