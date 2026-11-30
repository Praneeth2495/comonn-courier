const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const {
  listPostcodeZones,
  createPostcodeZone,
  updatePostcodeZone,
  deletePostcodeZone,
} = require('../controllers/postcodeZone.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('rates'));

router.get('/', listPostcodeZones);
router.post('/', requireRole('ADMIN'), createPostcodeZone);
router.patch('/:id', requireRole('ADMIN'), updatePostcodeZone);
router.delete('/:id', requireRole('ADMIN'), deletePostcodeZone);

module.exports = router;
