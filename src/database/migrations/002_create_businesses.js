exports.up = (knex) => knex.raw(`
    CREATE TABLE businesses (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_type_id BIGINT UNSIGNED NOT NULL,
        business_code VARCHAR(30) NOT NULL UNIQUE,
        business_name VARCHAR(200) NOT NULL,
        legal_name VARCHAR(200),
        email VARCHAR(254),
        mobile VARCHAR(20),
        gst_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (gst_enabled IN (0, 1)),
        gstin VARCHAR(15),
        address TEXT,
        city VARCHAR(100),
        state VARCHAR(100),
        postal_code VARCHAR(15),
        country_code CHAR(2) NOT NULL DEFAULT 'IN',
        currency_code CHAR(3) NOT NULL DEFAULT 'INR',
        timezone VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
        default_language VARCHAR(10) NOT NULL DEFAULT 'en',
        status ENUM('ACTIVE', 'SUSPENDED', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
        INDEX (business_type_id, status),
        FOREIGN KEY (business_type_id) REFERENCES business_types(id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('businesses');
