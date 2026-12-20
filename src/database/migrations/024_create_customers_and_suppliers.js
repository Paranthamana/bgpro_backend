// The two registers have independent sequences and GST registrations.
exports.up = async knex => {
    for (const [table, prefix] of [['customers', 'CUS'], ['suppliers', 'SUP']]) {
        await knex.raw(`
            CREATE TABLE ${table} (
                id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                business_id BIGINT UNSIGNED NOT NULL,
                party_number INT UNSIGNED NOT NULL,
                code VARCHAR(16) GENERATED ALWAYS AS
                    (CONCAT('${prefix}', LPAD(party_number, GREATEST(6, CHAR_LENGTH(party_number)), '0'))) STORED,
                name VARCHAR(200) NOT NULL,
                contact_person VARCHAR(150),
                mobile VARCHAR(16),
                email VARCHAR(254),
                address TEXT,
                city VARCHAR(100),
                state VARCHAR(100),
                postal_code VARCHAR(15),
                gstin VARCHAR(15),
                opening_balance DECIMAL(19,4) NOT NULL DEFAULT 0,
                credit_limit DECIMAL(19,4) CHECK (credit_limit >= 0),
                credit_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                is_active BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_active IN (0, 1)),
                created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
                UNIQUE (business_id, id),
                UNIQUE (business_id, party_number),
                UNIQUE (business_id, gstin),
                INDEX (business_id, is_active, name),
                INDEX (business_id, mobile),
                FOREIGN KEY (business_id) REFERENCES businesses(id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        `);
    }
};

exports.down = async knex => {
    await knex.schema.dropTable('suppliers');
    await knex.schema.dropTable('customers');
};
