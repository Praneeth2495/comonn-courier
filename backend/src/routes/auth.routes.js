const rateLimit = require('express-rate-limit');
const router = require('express').Router();
const { register, login, me, updateProfile, changePassword, forgotPassword, setPassword } = require('../controllers/auth.controller');
const { requireAuth } = require('../middleware/auth');

const forgotPasswordLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 5 });
// skipSuccessfulRequests means only failed (401) attempts count toward the
// limit — a run of wrong passwords locks out, but it doesn't also penalize
// someone who logs in successfully several times in the same window.
// `message` matches the shape every other error response uses ({ error })
// so the frontend can read it the same way — see Login.jsx, which also
// pattern-matches "Access restricted" to add a clickable forgot-password
// link next to it.
const loginLimiter = rateLimit({
  windowMs: 30 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  message: { error: 'Access restricted for this username. Please try again after 30 minutes.' },
});

// Unlike login, every successful registration still counts against the
// limit (no skipSuccessfulRequests) — mass account creation from one IP is
// itself the abuse pattern this guards against, not just repeated
// failures.
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { error: 'Too many accounts created from this network. Please try again later.' },
});

// Guards against brute-forcing a set-password token by request volume
// alone — the token itself is already an unguessable random value (see
// accountProvisioning.js), this just stops a script from hammering the
// endpoint.
const setPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many attempts. Please try again later.' },
});

router.post('/register', registerLimiter, register);
router.post('/login', loginLimiter, login);
router.get('/me', requireAuth, me);
router.patch('/me', requireAuth, updateProfile);
router.post('/change-password', requireAuth, changePassword);
router.post('/forgot-password', forgotPasswordLimiter, forgotPassword);
router.post('/set-password', setPasswordLimiter, setPassword);

module.exports = router;
