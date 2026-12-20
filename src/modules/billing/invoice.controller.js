const validate = require('./invoice.validation');
const service = require('./invoice.service');
const response = require('../../shared/responses/api.response');
const sales = require('./sales.service');
const print = require('./invoice.print');
const pdf = require('./invoice.pdf');

exports.print = asPdf => async (req, res) => {
    const id = validate.id(req.params.id);
    const document = await sales.get(req.context, id);
    const layout = print.render(document, req.query.format);
    if (!asPdf) {
        res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
        return res.type('html').send(layout.html);
    }
    const buffer = await pdf(layout);
    res.set('Content-Disposition', 'inline; filename="invoice-' + id + '.pdf"');
    return res.type('application/pdf').send(buffer);
};

exports.profile = async (req, res) => {
    const data = await service.profile(req.context, validate.profile(req.body));
    return response.success(res, 'Invoice profile saved', data);
};
