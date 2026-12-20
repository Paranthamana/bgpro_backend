const products = require('../products/product.repository');
const AppError = require('../../shared/errors/app.error');
const calculate = require('./measurement.calculate');

exports.preview = async (context, kind, input) => {
    if (context.businessTypeCode !== 'GLASS_HARDWARE') throw new AppError('FEATURE_DISABLED');
    const product = await products.read(context, 'products').get(input.productId);
    if (!product?.active) throw new AppError('CATALOGUE_NOT_FOUND');
    return calculate(kind, input, product);
};
