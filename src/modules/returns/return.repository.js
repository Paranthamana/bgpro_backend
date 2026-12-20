const db = require('../../config/database');
const stock = require('../inventory/inventory.repository');
const AppError = require('../../shared/errors/app.error');
const cast = id => db.raw('CAST(? AS UNSIGNED)', [id]);
const asId = (key, alias) => db.raw('CAST(?? AS CHAR) AS ??', [key, alias]);
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const decode = row => row && { ...row, items: parse(row.items) };

function scoped(trx, context, sale) {
    const business_id = cast(context.businessId);
    const branch_id = cast(context.branchId);
    const actor = cast(context.userId);
    const key = sale ? 'invoice_id' : 'purchase_id';
    const returns = () => trx('goods_returns').where({ business_id, branch_id }).whereNotNull(key);
    const documents = id => trx(sale ? 'sales_invoices' : 'purchases').where({ business_id, branch_id, id: cast(id) });
    const select = () => returns().select(asId('id', 'id'), asId(key, 'sourceId'), 'status', 'reason', 'items',
        'amount', 'credit_applied as creditApplied', 'refund_amount as refundAmount', 'refund_method as refundMethod',
        asId('created_by', 'createdBy'), 'created_at as createdAt', asId('decided_by', 'decidedBy'),
        'decided_at as decidedAt', asId('refunded_by', 'refundedBy'), 'refunded_at as refundedAt');
    return {
        trx,
        async get(id) {
            const row = await select().where('id', cast(id)).first();
            if (!row) throw new AppError('RETURN_NOT_FOUND');
            return decode(row);
        },
        async replay(requestId) {
            return decode(await select().where('request_id', requestId).first());
        },
        async list({ page, limit, sourceId, status }) {
            const query = select();
            if (sourceId) query.where(key, cast(sourceId));
            if (status) query.where({ status });
            const rows = await query.orderBy('goods_returns.id', 'desc').offset((page - 1) * limit).limit(limit + 1);
            return { page, limit, hasMore: rows.length > limit, items: rows.slice(0, limit).map(decode) };
        },
        async source(id) {
            const row = await documents(id).first('total', 'balance', sale ? 'document' : 'status');
            if (!row || row.balance === null || (!sale && row.status !== 'RECEIVED')) {
                throw new AppError('RETURN_SOURCE_INVALID');
            }
            const lines = sale ? parse(row.document).items :
                await trx('purchase_items').where({ business_id, purchase_id: cast(id) })
                    .select(asId('id', 'id'), asId('product_id', 'productId'), 'product_name as description',
                        'unit_code as unitCode', 'quantity', 'taxable_amount as taxableAmount',
                        'gst_amount as gstAmount', 'total').orderBy('purchase_items.id');
            const units = await trx('units').where({ business_id }).whereIn('code', lines.map(line => line.unitCode))
                .select('code', 'dimension', asId('id', 'unitId'));
            const map = new Map(units.map(unit => [unit.code, unit]));
            const moves = stock.movements(trx, context);
            if (sale) moves.where('invoice_id', cast(id));
            else moves.whereIn('purchase_item_id', lines.map(line => cast(line.id)));
            const posted = await moves.select('invoice_line', asId('purchase_item_id', 'itemId'));
            const tracked = new Set(posted.map(m => sale ? m.invoice_line : m.itemId));
            lines.forEach((line, i) => {
                const unit = map.get(line.unitCode);
                if (!unit) throw new AppError('RETURN_SOURCE_INVALID');
                Object.assign(line, unit, { tracked: tracked.has(sale ? i + 1 : line.id) });
            });
            return { total: row.total, balance: row.balance, lines };
        },
        async history(id) {
            const rows = await returns().where({ [key]: cast(id), status: 'APPROVED' }).select('items');
            return rows.flatMap(row => parse(row.items));
        },
        async create(input, calculated) {
            await trx('goods_returns').insert({ business_id, branch_id, [key]: input.sourceId,
                request_id: input.requestId, reason: input.reason, created_by: actor,
                items: JSON.stringify(calculated.items), amount: calculated.amount });
            return this.replay(input.requestId);
        },
        async approve(row, calculated) {
            const { items, amount, creditApplied, refundAmount } = calculated;
            const changes = { returned_amount: trx.raw('returned_amount + CAST(? AS DECIMAL(19,4))', [amount]),
                credit_applied: trx.raw('credit_applied + CAST(? AS DECIMAL(19,4))', [creditApplied]) };
            if (!sale) Object.assign(changes, { version: trx.raw('version + 1'), updated_by: actor });
            await documents(row.sourceId).update(changes);
            await returns().where('id', cast(row.id)).update({ status: 'APPROVED', items: JSON.stringify(items),
                amount, credit_applied: creditApplied, refund_amount: refundAmount,
                decided_by: actor, decided_at: trx.fn.now(3) });
        },
        cancel: id => returns().where('id', cast(id)).update({
            status: 'CANCELLED', decided_by: actor, decided_at: trx.fn.now(3) }),
        refund: (id, method) => returns().where('id', cast(id)).update({
            refund_method: method, refunded_by: actor, refunded_at: trx.fn.now(3) })
    };
}

exports.read = (context, sale, fn) => db.transaction(trx => fn(scoped(trx, context, sale)));
exports.write = (context, sale, fn) => stock.write(context, trx => fn(scoped(trx, context, sale)));
