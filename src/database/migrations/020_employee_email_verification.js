exports.up = knex => knex.raw(`ALTER TABLE email_challenges
    MODIFY purpose ENUM('LOGIN','RESET','VERIFY_EMPLOYEE') NOT NULL`);

exports.down = async knex => {
    if (await knex('email_challenges').where({ purpose: 'VERIFY_EMPLOYEE' }).first('user_id')) {
        throw new Error('Employee email challenges exist. Resolve them before rollback.');
    }
    await knex.raw("ALTER TABLE email_challenges MODIFY purpose ENUM('LOGIN','RESET') NOT NULL");
};
