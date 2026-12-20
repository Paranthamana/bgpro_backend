const healthRepository = require('./health.repository');

const getServerHealth = () => {
    return {
        application: process.env.APP_NAME || 'BGPro',
        version: process.env.APP_VERSION || '1.0.0',
        status: 'RUNNING',
        timestamp: new Date().toISOString()
    };
};

const getDatabaseHealth = async () => {
    await healthRepository.checkDatabase();

    return {
        database: 'CONNECTED',
        timestamp: new Date().toISOString()
    };
};

module.exports = {
    getServerHealth,
    getDatabaseHealth
};