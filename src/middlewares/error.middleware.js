const apiResponse = require('../shared/responses/api.response');
const AppError = require('../shared/errors/app.error');
module.exports = (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof AppError) {
        return apiResponse.error(res, err.message, err.code, err.statusCode);
    }
    if (err.type === 'entity.parse.failed') {
        return apiResponse.error(res, 'Invalid JSON request', 'INVALID_JSON', 400);
    }
    if (err.type === 'entity.too.large') {
        return apiResponse.error(res, 'Request body too large', 'PAYLOAD_TOO_LARGE', 413);
    }
    console.error('Request failed:', err.code || err.name || 'UNKNOWN_ERROR');
    return apiResponse.error(res, 'Internal server error', 'INTERNAL_SERVER_ERROR', 500);
};
