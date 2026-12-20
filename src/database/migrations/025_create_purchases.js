exports.up = knex => knex.raw(`
    CREATE TABLE purchases (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        supplier_id BIGINT UNSIGNED NOT NULL,
        supplier_name VARCHAR(200) NOT NULL,
        supplier_gstin VARCHAR(15),
        invoice_number VARCHAR(100) NOT NULL,
        invoice_date DATE NOT NULL,
        financial_year SMALLINT GENERATED ALWAYS AS
            (YEAR(invoice_date) - IF(MONTH(invoice_date) < 4, 1, 0)) STORED,
        status ENUM('DRAFT','RECEIVED','CANCELLED') NOT NULL DEFAULT 'DRAFT',
        active_invoice VARCHAR(100) GENERATED ALWAYS AS
            (IF(status = 'CANCELLED', NULL, invoice_number)) STORED,
        tax_mode ENUM('NON_GST','INCLUSIVE','EXCLUSIVE') NOT NULL,
        subtotal DECIMAL(19,4) NOT NULL CHECK (subtotal >= 0),
        discount DECIMAL(19,4) NOT NULL, CHECK (discount BETWEEN 0 AND subtotal),
        taxable_amount DECIMAL(19,4) NOT NULL CHECK (taxable_amount >= 0),
        gst_amount DECIMAL(19,4) NOT NULL CHECK (gst_amount >= 0),
        additional_charges DECIMAL(19,4) NOT NULL CHECK (additional_charges >= 0),
        total DECIMAL(19,4) NOT NULL, CHECK (total = taxable_amount + gst_amount + additional_charges AND total > 0),
        paid_amount DECIMAL(19,4) NOT NULL DEFAULT 0, CHECK (paid_amount BETWEEN 0 AND total),
        balance DECIMAL(19,4) GENERATED ALWAYS AS (total - paid_amount) STORED,
        payment_status VARCHAR(10) GENERATED ALWAYS AS
            (IF(paid_amount = 0, 'UNPAID', IF(paid_amount = total, 'PAID', 'PARTIAL'))) STORED,
        version INT UNSIGNED NOT NULL DEFAULT 1,
        created_by BIGINT UNSIGNED NOT NULL,
        updated_by BIGINT UNSIGNED NOT NULL,
        finalized_by BIGINT UNSIGNED,
        finalized_at DATETIME(3),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE (business_id, id),
        UNIQUE (business_id, supplier_id, financial_year, active_invoice),
        INDEX (business_id, branch_id, invoice_date, id),
        INDEX (business_id, supplier_id, status),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, supplier_id) REFERENCES suppliers(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, updated_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, finalized_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = knex => knex.schema.dropTable('purchases');
