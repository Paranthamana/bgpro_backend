exports.up = knex => knex.raw(`
    CREATE TABLE super_admins (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(254) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        status ENUM('ACTIVE','DISABLED') NOT NULL DEFAULT 'ACTIVE',
        last_login_at DATETIME(3),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
`);
exports.down = knex => knex.schema.dropTable('super_admins');
