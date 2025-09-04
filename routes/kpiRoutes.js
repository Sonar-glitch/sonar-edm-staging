const express = require('express');
const router = express.Router();
const kpiController = require('../controllers/kpiController');

router.get('/latest', kpiController.getLatestKpis);

module.exports = router;
