// Historical invoice documents have no proof of payment. Keep their settlement unknown.
exports.up = knex => knex.raw(`
    ALTER TABLE sales_invoices
        ADD COLUMN checkout_key VARCHAR(64) COLLATE utf8mb4_bin,
        ADD COLUMN checkout_payload JSON,
        ADD COLUMN paid_amount DECIMAL(19,4),
        ADD COLUMN due_date DATE,
        ADD COLUMN balance DECIMAL(19,4) GENERATED ALWAYS AS (total - paid_amount) STORED,
        ADD COLUMN payment_status VARCHAR(12) GENERATED ALWAYS AS
            (CASE WHEN paid_amount IS NULL THEN 'UNRECORDED' WHEN paid_amount = total THEN 'PAID'
                  WHEN paid_amount = 0 THEN 'UNPAID' ELSE 'PARTIAL' END) STORED,
        ADD CONSTRAINT sales_paid_range CHECK (paid_amount BETWEEN 0 AND total),
        ADD UNIQUE KEY checkout_once (business_id, branch_id, checkout_key),
        ADD INDEX customer_balance (business_id, customer_id, payment_status)
`);

exports.down = async knex => {
    if (await knex('sales_invoices').whereNotNull('paid_amount').first('id')) {
        throw new Error('Cannot remove recorded settlements');
    }
    // MySQL may replace the implicit customer foreign-key index with customer_balance.
    const [indexes] = await knex.raw('SHOW INDEX FROM sales_invoices');
    const candidates = indexes.filter(i => i.Key_name !== 'customer_balance'
        && i.Seq_in_index === 1 && i.Column_name === 'business_id');
    if (!candidates.some(i => indexes.some(j => j.Key_name === i.Key_name
        && j.Seq_in_index === 2 && j.Column_name === 'customer_id'))) {
        await knex.raw('ALTER TABLE sales_invoices ADD INDEX invoice_customer (business_id, customer_id)');
    }
    await knex.raw(`ALTER TABLE sales_invoices DROP CHECK sales_paid_range,
        DROP INDEX checkout_once, DROP INDEX customer_balance,
        DROP COLUMN payment_status, DROP COLUMN balance, DROP COLUMN paid_amount,
        DROP COLUMN checkout_key, DROP COLUMN checkout_payload, DROP COLUMN due_date`);
};
