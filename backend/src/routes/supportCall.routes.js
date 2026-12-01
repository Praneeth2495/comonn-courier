const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const { listSupportCalls } = require('../controllers/supportCall.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('calls'));

router.get('/', listSupportCalls);

module.exports = router;
