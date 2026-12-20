
const express = require('express');

const healthController = require('./health.controller');

const router = express.Router();

// Server health check
router.get('/', healthController.getServerHealth);

// Database health check
router.get('/db', healthController.getDatabaseHealth);

module.exports = router;
