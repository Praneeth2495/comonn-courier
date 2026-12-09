const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const {
  listSubContractors,
  createSubContractor,
  getSubContractor,
  updateSubContractor,
  approveSubContractor,
  inviteSubContractor,
} = require('../controllers/subContractor.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('subcontractors'));
router.get('/', listSubContractors);
router.post('/', createSubContractor);
router.post('/invite', inviteSubContractor);
router.get('/:id', getSubContractor);
router.patch('/:id', updateSubContractor);
router.patch('/:id/approve', approveSubContractor);

module.exports = router;
