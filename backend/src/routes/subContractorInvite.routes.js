const router = require('express').Router();
const { getSubContractorInvite, submitSubContractorInvite } = require('../controllers/subContractor.controller');

// Public — no requireAuth, same trust model as onboardingInvite.routes.js:
// the unguessable token itself is the only gate.
router.get('/:token', getSubContractorInvite);
router.post('/:token', submitSubContractorInvite);

module.exports = router;
