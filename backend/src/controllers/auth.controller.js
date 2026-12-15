const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { prisma } = require('../config/db');
const { signUserToken } = require('../utils/jwt');
const { sendEmail } = require('../services/emailService');
const { issuePasswordSetToken, passwordSetUrl } = require('../services/accountProvisioning');
const { ensureReferralCode, applyReferralToNewUser } = require('../services/referralService');

// Internal roles only — a CUSTOMER can stay logged in on as many devices
// as they like, same as before this existed.
const SINGLE_SESSION_ROLES = ['ADMIN', 'STAFF', 'ACCOUNTS', 'DRIVER'];

// Every place that hands back a fresh JWT after establishing identity
// (login, set-password) goes through this instead of calling
// signUserToken directly, so a new login/password-set always invalidates
// whatever session that user had open elsewhere — see the
// User.currentSessionId schema comment and middleware/auth.js for the
// other half of this (the per-request check that actually rejects a
// stale token).
async function issueSessionToken(user) {
  if (!SINGLE_SESSION_ROLES.includes(user.role)) return signUserToken(user);
  const sessionId = crypto.randomUUID();
  await prisma.user.update({ where: { id: user.id }, data: { currentSessionId: sessionId } });
  return signUserToken(user, { sessionId });
}

// Shared by every place a customer picks their own password (register,
// change-password, set-password) — guest-checkout accounts are exempt
// since accountProvisioning.js generates those randomly, never from user
// input. Returns an error string, or null when the password is strong
// enough.
function passwordPolicyError(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include at least one number.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must include at least one special character.';
  return null;
}

async function register(req, res, next) {
  try {
    const { email, password, fullName, phone, company, isBusinessAccount, gstNumber, referralCode } = req.body;
    if (!email || !password || !fullName) {
      return res.status(400).json({ error: 'email, password and fullName are required' });
    }
    const passwordError = passwordPolicyError(password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    // Business accounts require a business name + GST in — a plain
    // personal account never shows or needs either (see Register.jsx's
    // account-type toggle).
    if (isBusinessAccount && (!company?.trim() || !gstNumber?.trim())) {
      return res.status(400).json({ error: 'Business name and GST number are required for a business account' });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) return res.status(409).json({ error: 'An account with this email already exists' });

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        fullName,
        phone,
        company: isBusinessAccount ? company.trim() : (company || null),
        isBusinessAccount: Boolean(isBusinessAccount),
        gstNumber: isBusinessAccount ? gstNumber.trim() : null,
        role: 'CUSTOMER',
        // Self-registered — the password is real from the moment of
        // creation (unlike a guest-checkout account's random placeholder
        // one), so this never becomes a candidate for the account-setup
        // follow-up email.
        passwordSetAt: new Date(),
      },
    });
    if (referralCode) await applyReferralToNewUser(user.id, referralCode);

    const token = signUserToken(user);
    res.status(201).json({
      token,
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role },
    });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'email and password are required' });

    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    if (!user || !user.isActive) return res.status(401).json({ error: 'Invalid credentials' });

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = await issueSessionToken(user);
    res.json({
      token,
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, allowedPages: user.allowedPages, allowedOrderTabs: user.allowedOrderTabs, allowedAccountsTabs: user.allowedAccountsTabs, allowedOverviewTabs: user.allowedOverviewTabs, allowedPrintLabelTabs: user.allowedPrintLabelTabs, allowedBatchScanTabs: user.allowedBatchScanTabs },
    });
  } catch (err) {
    next(err);
  }
}

async function me(req, res, next) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true, email: true, fullName: true, phone: true, company: true, gstNumber: true, isBusinessAccount: true, role: true, allowedPages: true, allowedOrderTabs: true, allowedAccountsTabs: true, allowedOverviewTabs: true, allowedPrintLabelTabs: true, allowedBatchScanTabs: true, createdAt: true, referralCode: true, walletBalance: true },
    });
    if (!user) return res.status(404).json({ error: 'User not found' });
    // Lazily backfilled here (not at every signup) so existing accounts
    // pick one up the first time their profile page actually needs it.
    if (user.role === 'CUSTOMER' && !user.referralCode) {
      user.referralCode = await ensureReferralCode(user.id);
    }
    res.json({ user });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/auth/me — update the logged-in user's own profile details.
 * Email is deliberately not editable here — it's the login identifier and
 * is also used to match guest orders, so changing it needs its own
 * verification flow rather than a plain field edit.
 */
async function updateProfile(req, res, next) {
  try {
    const { fullName, phone, company, gstNumber } = req.body;
    if (fullName !== undefined && !fullName.trim()) {
      return res.status(400).json({ error: 'fullName cannot be empty' });
    }

    const existing = await prisma.user.findUnique({ where: { id: req.user.id }, select: { company: true, gstNumber: true, isBusinessAccount: true } });

    const data = {};
    if (fullName !== undefined) data.fullName = fullName.trim();
    if (phone !== undefined) data.phone = phone.trim() || null;
    if (company !== undefined) data.company = company.trim() || null;
    if (gstNumber !== undefined) data.gstNumber = gstNumber.trim() || null;

    // A personal account becomes a business one the moment both a business
    // name and GST number end up on file — one-way, same as at
    // registration (see User.isBusinessAccount's schema comment): this
    // never reverts an already-business account back to personal even if
    // one field is later cleared.
    if (!existing.isBusinessAccount) {
      const effectiveCompany = data.company !== undefined ? data.company : existing.company;
      const effectiveGst = data.gstNumber !== undefined ? data.gstNumber : existing.gstNumber;
      if (effectiveCompany && effectiveGst) data.isBusinessAccount = true;
    }

    const user = await prisma.user.update({
      where: { id: req.user.id },
      data,
      select: { id: true, email: true, fullName: true, phone: true, company: true, gstNumber: true, isBusinessAccount: true, role: true, createdAt: true },
    });
    res.json({ user });
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword are required' });
    }
    const passwordError = passwordPolicyError(newPassword);
    if (passwordError) return res.status(400).json({ error: passwordError });

    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/auth/forgot-password — always responds { ok: true } regardless
 * of whether the email matches an account, so this can't be used to probe
 * for registered emails. If it does match, emails a fresh 24h set-password
 * link (same mechanism used for the initial auto-created-account email).
 */
async function forgotPassword(req, res, next) {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'email is required' });

    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    if (user && user.isActive) {
      const rawToken = await issuePasswordSetToken(user.id);
      await sendEmail({
        to: user.email,
        from: process.env.EMAIL_FROM_NOREPLY || 'Comonn <noreply@comonn.in>',
        subject: 'Reset your Comonn password',
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#171C2C;">
            <h2 style="color:#0E1B3D;margin-bottom:8px;">Reset your password</h2>
            <p style="font-size:13.5px;color:#5B6478;line-height:1.6;">Hi ${user.fullName || ''},</p>
            <p style="font-size:13.5px;color:#5B6478;line-height:1.6;">Click the link below to set a new password for your Comonn account.</p>
            <p style="margin:22px 0;"><a href="${passwordSetUrl(rawToken)}" style="background:#FF5A36;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">Reset password →</a></p>
            <p style="font-size:12px;color:#8A93A6;">This link expires in 24 hours. If you didn't request this, you can safely ignore this email.</p>
          </div>
        `,
      });
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/auth/set-password — consumes a token from either the
 * auto-created-account welcome email or a forgot-password request, sets
 * the password, and logs the customer straight in.
 */
async function setPassword(req, res, next) {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ error: 'token and password are required' });
    const passwordError = passwordPolicyError(password);
    if (passwordError) return res.status(400).json({ error: passwordError });

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const record = await prisma.passwordSetToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt < new Date()) {
      return res.status(400).json({ error: 'This link is invalid or has expired. Request a new one from the login page.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.update({ where: { id: record.userId }, data: { passwordHash, passwordSetAt: new Date() } });
    // Invalidate every other still-usable token for this user — e.g. a
    // guest who has both the print-labels-page "Set up my password" link
    // and the delayed account-setup email's link outstanding at once —
    // so a stale second link can't silently overwrite the password again
    // after this one has already taken effect. A genuinely new
    // forgot-password request afterward is unaffected since it mints its
    // own fresh token row that doesn't exist yet at this point.
    await prisma.passwordSetToken.updateMany({
      where: { userId: record.userId, usedAt: null },
      data: { usedAt: new Date() },
    });

    const jwtToken = await issueSessionToken(user);
    res.json({
      token: jwtToken,
      user: { id: user.id, email: user.email, fullName: user.fullName, role: user.role, allowedPages: user.allowedPages, allowedOrderTabs: user.allowedOrderTabs, allowedAccountsTabs: user.allowedAccountsTabs, allowedOverviewTabs: user.allowedOverviewTabs, allowedPrintLabelTabs: user.allowedPrintLabelTabs, allowedBatchScanTabs: user.allowedBatchScanTabs },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { register, login, me, updateProfile, changePassword, forgotPassword, setPassword };
