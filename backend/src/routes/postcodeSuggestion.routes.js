const router = require('express').Router();
const { requireAuth, requireRole, requirePage } = require('../middleware/auth');
const {
  listPostcodeSuggestions,
  createPostcodeSuggestion,
  updatePostcodeSuggestion,
  deletePostcodeSuggestion,
} = require('../controllers/postcodeSuggestion.controller');

router.use(requireAuth, requireRole('ADMIN', 'STAFF', 'ACCOUNTS'), requirePage('rates'));

router.get('/', listPostcodeSuggestions);
router.post('/', requireRole('ADMIN'), createPostcodeSuggestion);
router.patch('/:id', requireRole('ADMIN'), updatePostcodeSuggestion);
router.delete('/:id', requireRole('ADMIN'), deletePostcodeSuggestion);

module.exports = router;
