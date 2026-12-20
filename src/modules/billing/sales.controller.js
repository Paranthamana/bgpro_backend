const service = require('./sales.service');
const validate = require('./sales.validation');
const invoice = require('./invoice.validation');
const response = require('../../shared/responses/api.response');

exports.preview = async (req, res) => response.success(res, 'Invoice preview calculated',
    await service.preview(req.context, invoice.sale(req.body)));

exports.checkout = fromHold => async (req, res) => {
    const input = validate.checkout(req.body, fromHold);
    if (fromHold) input.holdId = invoice.id(req.params.id);
    return response.success(res, 'Invoice saved', await service.checkout(req.context, input), 201);
};

exports.get = async (req, res) => response.success(res, 'Invoice retrieved',
    await service.get(req.context, invoice.id(req.params.id)));

exports.collect = async (req, res) => response.success(res, 'Payment recorded',
    await service.collect(req.context, invoice.id(req.params.id), validate.collection(req.body)));

exports.balance = async (req, res) => response.success(res, 'Customer balance retrieved',
    await service.balance(req.context, invoice.id(req.params.id)));

exports.list = holds => async (req, res) => response.success(res, holds ? 'Held bills retrieved' : 'Sales history retrieved',
    await service.list(req.context, validate.query(req.query), holds));

exports.hold = async (req, res) => response.success(res, 'Bill held',
    await service.hold(req.context, validate.hold(req.body)), 201);

exports.resume = async (req, res) => response.success(res, 'Held bill retrieved',
    await service.resume(req.context, invoice.id(req.params.id)));

exports.cancel = async (req, res) => response.success(res, 'Held bill cancelled',
    await service.cancel(req.context, invoice.id(req.params.id)));
