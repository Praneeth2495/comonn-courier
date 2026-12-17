const jwt = require('jsonwebtoken');
const { prisma } = require('../config/db');

function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

// Internal roles only (see auth.controller.js's issueSessionToken, which
// stamps these tokens with a sessionId in the first place) — a CUSTOMER
// token never has one, so isn't subject to this check.
const SINGLE_SESSION_ROLES = ['ADMIN', 'STAFF', 'ACCOUNTS', 'DRIVER'];

// Logging in (or setting a password) anywhere overwrites User.currentSessionId
// with a fresh value, which is what actually forces every OTHER device's
// already-issued token to fail this check on its next request — a JWT is
// otherwise valid until it expires regardless of a later login elsewhere,
// so this DB read (cheap, indexed PK lookup) is the only way to revoke one
// early. Only runs for the roles single-device applies to; a CUSTOMER
// token skips the query entirely.
async function checkSingleSession(payload) {
  if (!SINGLE_SESSION_ROLES.includes(payload.role) || !payload.sessionId) return true;
  const dbUser = await prisma.user.findUnique({ where: { id: payload.id }, select: { currentSessionId: true } });
  return Boolean(dbUser) && dbUser.currentSessionId === payload.sessionId;
}

// Throttles the lastSeenAt write below — an internal user's dashboard
// polls several endpoints every ~30s, so without this every one of those
// would otherwise issue its own UPDATE. Process-local (resets on deploy),
// which only means a just-restarted server re-writes once per user on
// their first request after — harmless, not worth persisting anywhere.
const LAST_SEEN_THROTTLE_MS = 60 * 1000;
const lastSeenWrittenAt = new Map();

// Fire-and-forget, internal roles only (see staffAvailability in
// admin.controller.js) — a CUSTOMER's browsing the storefront isn't
// "staff availability" and shouldn't cost a write on every request.
function touchLastSeen(userId, role) {
  if (!['ADMIN', 'STAFF', 'ACCOUNTS', 'DRIVER'].includes(role)) return;
  const now = Date.now();
  const last = lastSeenWrittenAt.get(userId) || 0;
  if (now - last < LAST_SEEN_THROTTLE_MS) return;
  lastSeenWrittenAt.set(userId, now);
  prisma.user.update({ where: { id: userId }, data: { lastSeenAt: new Date() } }).catch(() => {});
}

async function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing bearer token' });

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (!(await checkSingleSession(payload))) {
      return res.status(401).json({ error: 'You\'ve been logged out because this account signed in on another device.' });
    }
    req.user = payload; // { id, role, email }
    touchLastSeen(payload.id, payload.role);
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/** Usage: requireRole('ADMIN') or requireRole('ADMIN', 'STAFF') */
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

/**
 * Usage: requirePage('inventory') or requirePage('orders', 'accounts') for
 * a route reachable from either page's UI (OR logic — any one match
 * passes). Layer this AFTER requireRole(...) on a route, never standalone.
 * It only narrows STAFF/ACCOUNTS down to their individually-granted
 * User.allowedPages (see constants/pages.js); every other role that
 * already passed the preceding requireRole(...) (ADMIN, DRIVER) is waved
 * through unchanged, since the per-user page toggle only applies to
 * STAFF/ACCOUNTS. Reads allowedPages fresh from the DB (not the JWT) so an
 * admin's toggle takes effect immediately, without the affected user
 * needing to log out and back in.
 */
function requirePage(...pageKeys) {
  return async (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    if (req.user.role !== 'STAFF' && req.user.role !== 'ACCOUNTS') return next();
    try {
      const dbUser = await prisma.user.findUnique({ where: { id: req.user.id }, select: { allowedPages: true } });
      if (!dbUser || !pageKeys.some((key) => dbUser.allowedPages.includes(key))) {
        return res.status(403).json({ error: 'Insufficient permissions' });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Populates req.user if a valid token is present, but does not reject if absent. */
async function optionalAuth(req, _res, next) {
  const token = extractBearerToken(req);
  if (!token) return next();
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (await checkSingleSession(payload)) req.user = payload;
  } catch (_err) {
    // ignore invalid (or now-superseded) token in optional mode
  }
  next();
}

module.exports = { requireAuth, requireRole, requirePage, optionalAuth };
