// Keep prior purchases at their original value. Only new invoice-mode requests round.
exports.up = knex => knex.raw(`
    ALTER TABLE purchases
        DROP CHECK purchases_chk_6,
        ADD COLUMN round_off DECIMAL(6,4) NOT NULL DEFAULT 0,
        ADD COLUMN invoice_details JSON,
        ADD CONSTRAINT purchase_rounding CHECK (ABS(round_off) <= 0.5000),
        ADD CONSTRAINT purchase_total CHECK
            (total = taxable_amount + gst_amount + additional_charges + round_off AND total > 0)
`);

exports.down = async knex => {
    if (await knex('purchases').whereNotNull('invoice_details').orWhere('round_off', '<>', 0).first('id')) {
        throw new Error('Cannot remove stored purchase invoice details');
    }
    await knex.raw(`
        ALTER TABLE purchases DROP CHECK purchase_total, DROP CHECK purchase_rounding,
            DROP COLUMN invoice_details, DROP COLUMN round_off,
            ADD CONSTRAINT purchases_chk_6 CHECK
                (total = taxable_amount + gst_amount + additional_charges AND total > 0)
    `);
};
