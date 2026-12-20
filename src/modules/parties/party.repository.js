const db = require('../../config/database');
const { randomUUID } = require('node:crypto');
const journal = require('../accounts/account.journal');
const { scaled } = require('../accounts/account.money');

function scoped(connection, context, resource) {
    const cast = value => connection.raw('CAST(? AS UNSIGNED)', [value]);
    const business_id = cast(context.businessId);
    const table = () => connection(resource).where({ business_id });
    const select = () => {
        const query = table().select(connection.raw('CAST(id AS CHAR) AS id'), 'code', 'name',
            'contact_person as contactPerson', 'mobile', 'email', 'address', 'city', 'state',
            'postal_code as postalCode', 'gstin', 'is_active as active',
            'created_at as createdAt', 'updated_at as updatedAt');
        if (context.permissions.includes('accounts.view') && context.features.includes('ACCOUNTS')) {
            query.select('opening_balance as openingBalance', 'credit_limit as creditLimit',
                'credit_days as creditDays');
        }
        return query;
    };
    return {
        previousOpening: id => table().where('id', cast(id)).forUpdate().first('opening_balance'),
        async opening(id, before, after) {
            const customer = resource === 'customers';
            const account = customer ? 'RECEIVABLE' : 'PAYABLE';
            const party = customer ? { customer_id: id } : { supplier_id: id };
            await journal.post(connection, context, 'party-opening:' + randomUUID(),
                [[account, 'OPENING_EQUITY', scaled(after) - scaled(before)]], party);
        },
        get: id => select().where('id', cast(id)).first(),
        list({ page, limit, status, q }) {
            const query = select();
            if (status !== 'ALL') query.where('is_active', status === 'ACTIVE');
            if (q) query.where(group => {
                for (const field of ['name', 'code', 'mobile', 'email', 'gstin', 'contact_person']) {
                    group.orWhereRaw('LOCATE(?, ??) > 0', [q, field]);
                }
            });
            return query.orderBy('name').orderBy('id').limit(limit + 1).offset((page - 1) * limit);
        },
        async create(values) {
            // Serialize the sequence for this business without blocking other tenants.
            await connection('businesses').where('id', business_id).forUpdate().first('id');
            const { last } = await table().max('party_number as last').first();
            await connection(resource).insert({ ...values, business_id, party_number: Number(last || 0) + 1 });
            const [rows] = await connection.raw('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
            return rows[0].id;
        },
        update: (id, values) => table().where('id', cast(id)).update(values)
    };
}

exports.read = (context, resource) => scoped(db, context, resource);
exports.write = (context, resource, operation) =>
    db.transaction(trx => operation(scoped(trx, context, resource)));
