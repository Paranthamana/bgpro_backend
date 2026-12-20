exports.up = knex => knex.raw(`
    CREATE TABLE products (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        product_number INT UNSIGNED NOT NULL,
        product_code VARCHAR(16) GENERATED ALWAYS AS (CONCAT('PRD', LPAD(product_number, GREATEST(6, CHAR_LENGTH(product_number)), '0'))) STORED,
        name VARCHAR(200) NOT NULL,
        category_id BIGINT UNSIGNED NOT NULL,
        unit_id BIGINT UNSIGNED NOT NULL,
        brand VARCHAR(120),
        thickness_mm DECIMAL(19,6) CHECK (thickness_mm > 0),
        purchase_price DECIMAL(19,4) CHECK (purchase_price >= 0),
        selling_price DECIMAL(19,4) NOT NULL CHECK (selling_price >= 0),
        gst_percent DECIMAL(7,4) CHECK (gst_percent BETWEEN 0 AND 100),
        hsn_code VARCHAR(16),
        barcode VARCHAR(100) COLLATE utf8mb4_bin,
        minimum_stock DECIMAL(19,6) NOT NULL DEFAULT 0 CHECK (minimum_stock >= 0),
        track_inventory BOOLEAN NOT NULL DEFAULT TRUE CHECK (track_inventory IN (0, 1)),
        UNIQUE (business_id, product_number),
        UNIQUE (business_id, product_code),
        UNIQUE (business_id, barcode),
        FOREIGN KEY (business_id, category_id) REFERENCES categories(business_id, id),
        FOREIGN KEY (business_id, unit_id) REFERENCES units(business_id, id),
        is_active BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_active IN (0, 1)),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE (business_id, id),
        INDEX (business_id, is_active, name),
        FOREIGN KEY (business_id) REFERENCES businesses(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = knex => knex.schema.dropTable('products');
