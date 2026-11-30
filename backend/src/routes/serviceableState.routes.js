const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const { listServiceableStates, setServiceableState } = require('../controllers/serviceableState.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('rates'));

router.get('/', listServiceableStates);
router.patch('/:state', requireRole('ADMIN'), setServiceableState);

module.exports = router;
