function change(knex, enable) {
    const added = enable ? ",'SALE_RETURN','PURCHASE_RETURN'" : '';
    const plus = enable ? ",'SALE_RETURN'" : '';
    const minus = enable ? ",'PURCHASE_RETURN'" : '';
    return knex.raw(`ALTER TABLE stock_movements
        DROP CHECK stock_movements_chk_2,
        MODIFY COLUMN kind ENUM('OPENING','PURCHASE','SALE','INCREASE','DECREASE','DAMAGE','TRANSFER_OUT','TRANSFER_IN'${added}) NOT NULL,
        ADD CONSTRAINT stock_movements_chk_2 CHECK (
            (kind IN ('OPENING','PURCHASE','INCREASE','TRANSFER_IN'${plus}) AND quantity_change > 0)
            OR (kind IN ('SALE','DECREASE','DAMAGE','TRANSFER_OUT'${minus}) AND quantity_change < 0)
        )`);
}
exports.up = knex => change(knex, true);
exports.down = async knex => {
    if (await knex('stock_movements').whereIn('kind', ['SALE_RETURN','PURCHASE_RETURN']).first('id')) {
        throw new Error('Cannot remove posted return movements');
    }
    await change(knex, false);
};
