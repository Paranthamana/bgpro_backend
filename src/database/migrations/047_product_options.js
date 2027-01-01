exports.up = knex => knex.raw(`
    ALTER TABLE products
        ADD COLUMN base_name VARCHAR(200) NULL,
        ADD COLUMN variant_label VARCHAR(60) NULL,
        ADD COLUMN size_label VARCHAR(60) NULL,
        ADD COLUMN family_key CHAR(36) NULL,
        ADD COLUMN photo_base64 MEDIUMTEXT CHARACTER SET ascii NULL,
        ADD INDEX product_family (business_id, family_key)
`);

exports.down = async knex => {
    if (await knex('products').whereNotNull('base_name').orWhereNotNull('family_key')
        .orWhereNotNull('photo_base64').first('id')) throw new Error('Product options are in use');
    await knex.schema.alterTable('products', table => {
        table.dropIndex(['business_id', 'family_key'], 'product_family');
        table.dropColumns('base_name', 'variant_label', 'size_label', 'family_key', 'photo_base64');
    });
};
