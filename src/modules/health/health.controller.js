
const healthService = require('./health.service');

const apiResponse = require(
    '../../shared/responses/api.response'
);

const getServerHealth = (req, res, next) => {
    try {
        const data = healthService.getServerHealth();

        return apiResponse.success(
            res,
            'BGPro server is running',
            data
        );
    } catch (error) {
        next(error);
    }
};

const getDatabaseHealth = async (req, res, next) => {
    try {
        const data = await healthService.getDatabaseHealth();

        return apiResponse.success(
            res,
            'Database connected successfully',
            data
        );
    } catch (error) {
        console.error(
            'Database health check failed:',
            error.code || error.message
        );

        return apiResponse.error(
            res,
            'Database connection failed',
            'DATABASE_UNAVAILABLE',
            503
        );
    }
};

module.exports = {
    getServerHealth,
    getDatabaseHealth
};
