const db = require('../../config/database');

const checkDatabase = async () => {
    await db.raw('SELECT 1');
    return true;
};

module.exports = {
    checkDatabase
};