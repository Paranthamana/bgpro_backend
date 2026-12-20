const AppError = require('../../shared/errors/app.error');
const repository = require('./invoice.repository');
const document = require('./invoice.document');
const { decimal } = require('../purchase/purchase.validation');
const { calculate } = require('../purchase/purchase.calculate');

exports.compose = async (trx, context, input) => {
    const taxable = input.taxMode !== 'NON_GST';
    if (!context.features.includes(taxable ? 'GST_BILLING' : 'NON_GST_BILLING')) {
        throw new AppError('FEATURE_DISABLED');
    }
    try {
        return await repository.compose(trx, context, input, (seller, buyer, products) => {
            if (taxable && !seller.gstin) throw new AppError('INVALID_INVOICE');
            const lines = input.items.map(({ productId, quantity, discount }) => {
                if (decimal(discount) && !context.permissions.includes('billing.discount')) {
                    throw new AppError('PERMISSION_DENIED');
                }
                const product = products.get(productId);
                if (!product) throw new AppError('INVALID_INVOICE_REFERENCE');
                const qty = decimal(quantity, 6);
                if ((product.dimension === 'COUNT' && qty % 1000000n)
                    || (taxable && product.gst_percent === null)) throw new AppError('INVALID_INVOICE');
                return { productId, quantity: qty, price: decimal(product.selling_price),
                    rate: taxable ? decimal(product.gst_percent) : 0n, discount: decimal(discount) };
            });
            const { header, items } = calculate({ ...input, items: lines, charges: 0n, paid: 0n });
            for (const item of items) {
                const product = products.get(item.product_id);
                Object.assign(item, { product_name: product.name, unit_code: product.code, hsn_code: product.hsn_code });
            }
            return document(input, header, items, seller, buyer);
        });
    } catch (error) {
        if (error.code === 'INVALID_PURCHASE') throw new AppError('INVALID_INVOICE');
        throw error;
    }
};


exports.profile = async (context, profile) => {
    if (!context.isOwner) throw new AppError('PERMISSION_DENIED');
    return repository.profile(context, profile);
};
