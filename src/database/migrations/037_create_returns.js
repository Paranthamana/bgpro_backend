exports.up = knex => knex.raw(`
    CREATE TABLE goods_returns (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        business_id BIGINT UNSIGNED NOT NULL,
        branch_id BIGINT UNSIGNED NOT NULL,
        invoice_id BIGINT UNSIGNED,
        purchase_id BIGINT UNSIGNED,
        request_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
        reason VARCHAR(500) NOT NULL,
        items JSON NOT NULL,
        status ENUM('PENDING','APPROVED','CANCELLED') NOT NULL DEFAULT 'PENDING',
        amount DECIMAL(19,4) NOT NULL CHECK (amount >= 0),
        credit_applied DECIMAL(19,4),
        refund_amount DECIMAL(19,4),
        refund_method ENUM('CASH','UPI','CARD'),
        created_by BIGINT UNSIGNED NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        decided_by BIGINT UNSIGNED,
        decided_at DATETIME(3),
        refunded_by BIGINT UNSIGNED,
        refunded_at DATETIME(3),
        CHECK ((invoice_id IS NULL) <> (purchase_id IS NULL)),
        CHECK (credit_applied >= 0 AND refund_amount >= 0 AND amount = credit_applied + refund_amount),
        CHECK (refund_method IS NULL OR (status = 'APPROVED' AND refund_amount > 0)),
        UNIQUE (business_id, id),
        UNIQUE (business_id, branch_id, request_id),
        INDEX (business_id, branch_id, invoice_id, status),
        INDEX (business_id, branch_id, purchase_id, status),
        FOREIGN KEY (business_id, branch_id) REFERENCES branches(business_id, id),
        FOREIGN KEY (business_id, invoice_id) REFERENCES sales_invoices(business_id, id),
        FOREIGN KEY (business_id, purchase_id) REFERENCES purchases(business_id, id),
        FOREIGN KEY (business_id, created_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, decided_by) REFERENCES users(business_id, id),
        FOREIGN KEY (business_id, refunded_by) REFERENCES users(business_id, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = async knex => {
    if (await knex('goods_returns').first('id')) throw new Error('Cannot remove return history');
    await knex.schema.dropTable('goods_returns');
};
