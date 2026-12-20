exports.up = knex => knex.raw("ALTER TABLE sales_payments MODIFY method ENUM('CASH','UPI','CARD','BANK') NOT NULL");

exports.down = async knex => {
    if (await knex('sales_payments').where('method', 'BANK').first('id')) {
        throw new Error('Cannot remove recorded bank collections');
    }
    await knex.raw("ALTER TABLE sales_payments MODIFY method ENUM('CASH','UPI','CARD') NOT NULL");
};
