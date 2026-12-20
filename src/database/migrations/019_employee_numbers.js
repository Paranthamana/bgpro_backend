exports.up = async knex => {
    await knex.raw(`ALTER TABLE users
        ADD COLUMN employee_number INT UNSIGNED NULL,
        ADD UNIQUE KEY uq_business_employee (business_id, employee_number)`);
    // Older tenants may already have staff. Owners never consume a number.
    await knex.raw(`UPDATE users AS u
        JOIN (SELECT id, ROW_NUMBER() OVER (PARTITION BY business_id ORDER BY id) AS seq
              FROM users WHERE is_owner = FALSE) AS staff ON staff.id = u.id
        SET u.employee_number = staff.seq`);
};

exports.down = knex => knex.raw(`ALTER TABLE users
    DROP INDEX uq_business_employee, DROP COLUMN employee_number`);
