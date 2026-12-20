const success = (
    res,
    message,
    data = null,
    statusCode = 200
) => {
    return res.status(statusCode).json({
        success: true,
        message,
        data
    });
};

const error = (
    res,
    message,
    code = 'INTERNAL_SERVER_ERROR',
    statusCode = 500
) => {
    return res.status(statusCode).json({
        success: false,
        message,
        error: {
            code
        }
    });
};

module.exports = {
    success,
    error
};