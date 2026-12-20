exports.up = knex => knex.raw(`
    CREATE TABLE stock_movements (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        product_id BIGINT UNSIGNED NOT NULL,
        unit_id BIGINT UNSIGNED NOT NULL,
        kind ENUM('OPENING','PURCHASE','SALE','INCREASE','DECREASE','DAMAGE','TRANSFER_OUT','TRANSFER_IN') NOT NULL,
        quantity_change DECIMAL(19,6) NOT NULL,
        balance_after DECIMAL(19,6) NOT NULL CHECK (balance_after >= 0),
        reference_code VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
        other_branch_id BIGINT UNSIGNED,
        purchase_item_id BIGINT UNSIGNED,
        invoice_id BIGINT UNSIGNED,
        invoice_line INT UNSIGNED,
        reason VARCHAR(500),
        created_by BIGINT UNSIGNED NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        CHECK ((kind IN ('OPENING','PURCHASE','INCREASE','TRANSFER_IN') AND quantity_change > 0)
            OR (kind IN ('SALE','DECREASE','DAMAGE','TRANSFER_OUT') AND quantity_change < 0)),
        CHECK ((kind = 'PURCHASE') = (purchase_item_id IS NOT NULL)),
        CHECK ((kind = 'SALE') = (invoice_id IS NOT NULL)),
        CHECK ((kind = 'SALE') = (invoice_line IS NOT NULL)),
        CHECK ((kind IN ('TRANSFER_IN','TRANSFER_OUT')) = (other_branch_id IS NOT NULL)),
        CHECK (other_branch_id <> branch_id),
        UNIQUE (business_id, branch_id, reference_code),
        UNIQUE (business_id, purchase_item_id),
        UNIQUE (business_id, invoice_id, invoice_line),
        INDEX (business_id, branch_id, product_id, id),
        INDEX (business_id, branch_id, id),
        FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id),
        FOREIGN KEY (business_id, unit_id) REFERENCES units(business_id, id),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, other_branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, purchase_item_id) REFERENCES purchase_items(business_id, id),
        FOREIGN KEY (business_id, invoice_id) REFERENCES sales_invoices(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('stock_movements').first('id')) throw new Error('Cannot drop recorded stock movements');
    await knex.schema.dropTable('stock_movements');
};
