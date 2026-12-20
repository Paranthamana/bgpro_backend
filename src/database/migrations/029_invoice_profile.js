exports.up = knex => knex.schema.alterTable('businesses', table => table.json('invoice_profile'));

exports.down = async knex => {
    if (await knex('businesses').whereNotNull('invoice_profile').first('id')) {
        throw new Error('Cannot remove saved invoice profiles');
    }
    await knex.schema.alterTable('businesses', table => table.dropColumn('invoice_profile'));
};
