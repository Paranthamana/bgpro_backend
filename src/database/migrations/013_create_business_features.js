exports.up = (knex) => knex.raw(`
    CREATE TABLE business_features (
        business_id BIGINT UNSIGNED NOT NULL,
        feature_id BIGINT UNSIGNED NOT NULL,
        is_enabled BOOLEAN NOT NULL DEFAULT FALSE CHECK (is_enabled IN (0, 1)),
        configuration JSON,
        PRIMARY KEY (business_id, feature_id),
        INDEX (business_id, is_enabled),
        FOREIGN KEY (business_id) REFERENCES businesses(id),
        FOREIGN KEY (feature_id) REFERENCES features(id),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
`);

exports.down = (knex) => knex.schema.dropTable('business_features');
