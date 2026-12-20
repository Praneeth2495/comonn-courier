const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const { listSupportCalls, resolveSupportCall } = require('../controllers/supportCall.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('calls'));

router.get('/', listSupportCalls);
router.patch('/:id/resolve', resolveSupportCall);

module.exports = router;
