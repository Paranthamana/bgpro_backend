// Import pre-inventory documents by posting time, not the dates printed on them.
// A missing product, changed unit or negative balance must stop the import for reconciliation.
exports.up = async knex => {
    if (await knex('stock_movements').first('id')) throw new Error('Stock history has already started');
    await knex.raw(`
        INSERT INTO stock_movements (business_id, branch_id, product_id, unit_id, kind,
            quantity_change, balance_after, reference_code, purchase_item_id, invoice_id,
            invoice_line, created_by, created_at)
        WITH history AS (
            SELECT p.business_id, p.branch_id, i.product_id, i.unit_id, i.unit_code,
                'PURCHASE' AS kind, i.quantity AS delta, CONCAT('purchase:', i.id) AS ref,
                i.id AS purchase_item_id, NULL AS invoice_id, NULL AS invoice_line,
                p.finalized_by AS actor, p.finalized_at AS posted
            FROM purchases p JOIN purchase_items i
                ON i.business_id = p.business_id AND i.purchase_id = p.id
            WHERE p.status = 'RECEIVED'
            UNION ALL
            SELECT s.business_id, s.branch_id, j.product_id, NULL, j.unit_code,
                'SALE', -j.quantity, CONCAT('sale:', s.id, ':', j.line_no),
                NULL, s.id, j.line_no, s.created_by, s.created_at
            FROM sales_invoices s JOIN JSON_TABLE(s.document, '$.items[*]' COLUMNS (
                line_no FOR ORDINALITY,
                product_id BIGINT UNSIGNED PATH '$.productId' ERROR ON EMPTY ERROR ON ERROR,
                unit_code VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci
                    PATH '$.unitCode' ERROR ON EMPTY ERROR ON ERROR,
                quantity DECIMAL(19,6) PATH '$.quantity' ERROR ON EMPTY ERROR ON ERROR
            )) j
        )
        SELECT h.business_id, h.branch_id, h.product_id,
            IF((h.unit_id IS NULL OR h.unit_id = u.id) AND h.unit_code = u.code, u.id, NULL),
            h.kind, h.delta,
            SUM(h.delta) OVER (PARTITION BY h.business_id, h.branch_id, h.product_id
                ORDER BY h.posted, h.kind, h.purchase_item_id, h.invoice_id, h.invoice_line ROWS UNBOUNDED PRECEDING),
            h.ref, h.purchase_item_id, h.invoice_id, h.invoice_line, h.actor, h.posted
        FROM history h LEFT JOIN products p ON h.business_id = p.business_id AND p.id = h.product_id
        LEFT JOIN units u ON u.business_id = p.business_id AND u.id = p.unit_id
        WHERE p.track_inventory = 1 OR p.id IS NULL
        ORDER BY h.posted, h.kind, h.purchase_item_id, h.invoice_id, h.invoice_line
    `);
};

exports.down = async knex => {
    if (await knex('stock_movements').first('id')) throw new Error('Cannot roll back recorded stock history');
};
