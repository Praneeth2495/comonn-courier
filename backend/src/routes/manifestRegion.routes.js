const router = require('express').Router();
const { requireAuth, requireRole } = require('../middleware/auth');
const { listManifestRegions, createManifestRegion, updateManifestRegion, deleteManifestRegion } = require('../controllers/manifestRegion.controller');

router.get('/', requireAuth, requireRole('ADMIN', 'STAFF'), listManifestRegions);
router.post('/', requireAuth, requireRole('ADMIN'), createManifestRegion);
router.patch('/:id', requireAuth, requireRole('ADMIN'), updateManifestRegion);
router.delete('/:id', requireAuth, requireRole('ADMIN'), deleteManifestRegion);

module.exports = router;
