exports.up = knex => knex.raw(`
    ALTER TABLE sales_invoices
        ADD COLUMN returned_amount DECIMAL(19,4) NOT NULL DEFAULT 0,
        ADD COLUMN credit_applied DECIMAL(19,4) NOT NULL DEFAULT 0,
        ADD CONSTRAINT sales_invoices_return_range CHECK
            (returned_amount BETWEEN 0 AND total AND credit_applied BETWEEN 0 AND returned_amount
             AND paid_amount + credit_applied <= total),
        MODIFY COLUMN balance DECIMAL(19,4) GENERATED ALWAYS AS (total - paid_amount - credit_applied) STORED,
        MODIFY COLUMN payment_status VARCHAR(12) GENERATED ALWAYS AS
            (CASE WHEN paid_amount IS NULL THEN 'UNRECORDED' WHEN returned_amount = total THEN 'RETURNED'
                  WHEN paid_amount + credit_applied = total THEN 'PAID'
                  WHEN paid_amount = 0 THEN 'UNPAID' ELSE 'PARTIAL' END) STORED
`);

exports.down = async knex => {
    if (await knex('sales_invoices').where('returned_amount', '>', 0).first('id')) {
        throw new Error('Cannot remove posted return amounts');
    }
    await knex.raw(`ALTER TABLE sales_invoices
        DROP CHECK sales_invoices_return_range,
        MODIFY COLUMN balance DECIMAL(19,4) GENERATED ALWAYS AS (total - paid_amount) STORED,
        MODIFY COLUMN payment_status VARCHAR(12) GENERATED ALWAYS AS
            (CASE WHEN paid_amount IS NULL THEN 'UNRECORDED' WHEN paid_amount = total THEN 'PAID'
                  WHEN paid_amount = 0 THEN 'UNPAID' ELSE 'PARTIAL' END) STORED,
        DROP COLUMN returned_amount, DROP COLUMN credit_applied`);
};
