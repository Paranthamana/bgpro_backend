exports.up = knex => knex.raw(`
    CREATE TABLE purchase_items (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        purchase_id BIGINT UNSIGNED NOT NULL,
        product_id BIGINT UNSIGNED NOT NULL,
        product_name VARCHAR(200) NOT NULL,
        unit_id BIGINT UNSIGNED NOT NULL,
        unit_code VARCHAR(20) NOT NULL,
        quantity DECIMAL(19,6) NOT NULL CHECK (quantity > 0),
        unit_price DECIMAL(19,4) NOT NULL CHECK (unit_price >= 0),
        subtotal DECIMAL(19,4) NOT NULL CHECK (subtotal >= 0),
        discount DECIMAL(19,4) NOT NULL, CHECK (discount BETWEEN 0 AND subtotal),
        gst_percent DECIMAL(7,4) NOT NULL CHECK (gst_percent BETWEEN 0 AND 100),
        taxable_amount DECIMAL(19,4) NOT NULL CHECK (taxable_amount >= 0),
        gst_amount DECIMAL(19,4) NOT NULL CHECK (gst_amount >= 0),
        total DECIMAL(19,4) NOT NULL, CHECK (total = taxable_amount + gst_amount),
        UNIQUE (business_id, id),
        INDEX (business_id, purchase_id, id),
        FOREIGN KEY (business_id, purchase_id) REFERENCES purchases(business_id, id),
        FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id),
        FOREIGN KEY (business_id, unit_id) REFERENCES units(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = knex => knex.schema.dropTable('purchase_items');
