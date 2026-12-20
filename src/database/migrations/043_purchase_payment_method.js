exports.up = knex => knex.raw("ALTER TABLE purchases ADD COLUMN initial_payment_method ENUM('CASH','BANK','UPI','CARD')");
exports.down = async knex => {
    if (await knex('purchases').whereNotNull('initial_payment_method').first('id')) {
        throw new Error('Cannot delete recorded supplier payment methods');
    }
    await knex.schema.alterTable('purchases', table => table.dropColumn('initial_payment_method'));
};
