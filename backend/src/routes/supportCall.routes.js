const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const { listSupportCalls, resolveSupportCall, getEscalatedCount } = require('../controllers/supportCall.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('calls'));

router.get('/escalated-count', getEscalatedCount);
router.get('/', listSupportCalls);
router.patch('/:id/resolve', resolveSupportCall);

module.exports = router;
