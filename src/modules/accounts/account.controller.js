const validate = require('./account.validation');
const service = require('./account.service');
const response = require('../../shared/responses/api.response');

exports.read = action => async (req, res) => response.success(res, 'Account details retrieved',
    await service.read(req.context, action, validate.query(req.query)));
exports.party = customer => async (req, res) => response.success(res, 'Ledger retrieved',
    await service.party(req.context, customer, validate.id(req.params.id), validate.query(req.query)));
exports.add = async (req, res) => response.success(res, 'Voucher recorded',
    await service.add(req.context, validate.voucher(req.body)), 201);
exports.decide = action => async (req, res) => response.success(res, 'Voucher updated',
    await service.decide(req.context, validate.id(req.params.id), action,
        action === 'approve' ? null : validate.reason(req.body)));
exports.close = async (req, res) => response.success(res, 'Cash drawer closed',
    await service.close(req.context, validate.close(req.body)), 201);
exports.reopen = async (req, res) => response.success(res, 'Cash drawer reopened',
    await service.reopen(req.context, validate.id(req.params.id), validate.reason(req.body)));
