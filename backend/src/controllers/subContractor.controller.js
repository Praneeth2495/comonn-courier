const crypto = require('crypto');
const { prisma } = require('../config/db');
const { sendEmail } = require('../services/emailService');

/** GET /api/admin/sub-contractors?q=... */
async function listSubContractors(req, res, next) {
  try {
    const { q } = req.query;
    const where = {};
    if (q && q.trim()) {
      const term = q.trim();
      where.OR = [
        { name: { contains: term, mode: 'insensitive' } },
        { businessName: { contains: term, mode: 'insensitive' } },
        { email: { contains: term, mode: 'insensitive' } },
        { mobile1: { contains: term, mode: 'insensitive' } },
        { mobile2: { contains: term, mode: 'insensitive' } },
        { gst: { contains: term, mode: 'insensitive' } },
      ];
    }
    const subContractors = await prisma.subContractor.findMany({ where, orderBy: { createdAt: 'desc' } });
    res.json({ subContractors });
  } catch (err) {
    next(err);
  }
}

const REQUIRED_FIELDS = ['name', 'businessName', 'mobile1', 'mobile2', 'email', 'address', 'cityTown', 'district', 'state', 'countryCode', 'gst'];

/** POST /api/admin/sub-contractors — every field mandatory except reference/notes. */
async function createSubContractor(req, res, next) {
  try {
    const body = req.body;
    for (const field of REQUIRED_FIELDS) {
      if (!body[field]?.trim()) {
        return res.status(400).json({ error: `${field} is required` });
      }
    }

    const subContractor = await prisma.subContractor.create({
      data: {
        name: body.name.trim(),
        businessName: body.businessName.trim(),
        mobile1: body.mobile1.trim(),
        mobile2: body.mobile2.trim(),
        email: body.email.trim(),
        address: body.address.trim(),
        cityTown: body.cityTown.trim(),
        district: body.district.trim(),
        state: body.state.trim(),
        countryCode: body.countryCode.trim(),
        gst: body.gst.trim(),
        reference: body.reference?.trim() || null,
        notes: body.notes?.trim() || null,
        createdById: req.user.id,
      },
    });
    res.status(201).json({ subContractor });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/sub-contractors/:id — used by both the View and Edit popups. */
async function getSubContractor(req, res, next) {
  try {
    const subContractor = await prisma.subContractor.findUnique({ where: { id: req.params.id } });
    if (!subContractor) return res.status(404).json({ error: 'Sub contractor not found' });
    res.json({ subContractor });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/sub-contractors/:id — same required-field set as create. */
async function updateSubContractor(req, res, next) {
  try {
    const existing = await prisma.subContractor.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: 'Sub contractor not found' });

    const body = req.body;
    for (const field of REQUIRED_FIELDS) {
      if (!body[field]?.trim()) {
        return res.status(400).json({ error: `${field} is required` });
      }
    }

    const subContractor = await prisma.subContractor.update({
      where: { id: req.params.id },
      data: {
        name: body.name.trim(),
        businessName: body.businessName.trim(),
        mobile1: body.mobile1.trim(),
        mobile2: body.mobile2.trim(),
        email: body.email.trim(),
        address: body.address.trim(),
        cityTown: body.cityTown.trim(),
        district: body.district.trim(),
        state: body.state.trim(),
        countryCode: body.countryCode.trim(),
        gst: body.gst.trim(),
        reference: body.reference?.trim() || null,
        notes: body.notes?.trim() || null,
      },
    });
    res.json({ subContractor });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/admin/sub-contractors/:id/approve — body { approved: boolean }.
 * A deliberate separate endpoint from updateSubContractor (same split as
 * PartyInvoice's updateInvoice vs updateInvoiceStatus) so approving/
 * unapproving is a one-field, clearly-audited action rather than riding
 * along on a general edit.
 */
async function approveSubContractor(req, res, next) {
  try {
    const approved = Boolean(req.body.approved);
    const subContractor = await prisma.subContractor.update({
      where: { id: req.params.id },
      data: approved
        ? { approved: true, approvedAt: new Date(), approvedById: req.user.id }
        : { approved: false, approvedAt: null, approvedById: null },
    });
    res.json({ subContractor });
  } catch (err) {
    next(err);
  }
}

function inviteUrl(rawToken) {
  const base = (process.env.CLIENT_ORIGIN || 'https://www.comonn.in').split(',')[0].trim();
  return `${base}/subcontractor-form/${rawToken}`;
}

/**
 * POST /api/admin/sub-contractors/invite — body { email }. Emails a
 * one-time link to a public form (no login) the recipient fills in
 * themselves; same unguessable-token-is-the-only-gate model as
 * employee.controller.js's onboarding invite, and the same reason the
 * token is stored hashed (see schema comment on SubContractorInvite) —
 * a DB read alone can't produce a usable link.
 */
async function inviteSubContractor(req, res, next) {
  try {
    const email = req.body.email?.trim();
    if (!email) return res.status(400).json({ error: 'email is required' });

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const invite = await prisma.subContractorInvite.create({
      data: { tokenHash, email, createdById: req.user.id },
    });

    try {
      await sendEmail({
        to: email,
        from: 'Comonn Accounts <accounts@comonn.in>',
        subject: 'Complete your sub-contractor details for Comonn',
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#171C2C;">
            <h2 style="color:#0E1B3D;margin-bottom:8px;">Sub-contractor details</h2>
            <p style="font-size:13.5px;color:#5B6478;line-height:1.6;">Comonn has invited you to submit your business details as a hub-to-hub/last-mile sub-contractor. Please fill in the form using the link below.</p>
            <p style="margin:22px 0;"><a href="${inviteUrl(rawToken)}" style="background:#FF5A36;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">Fill my details →</a></p>
            <p style="font-size:12px;color:#8A93A6;">This link can only be used once. Once submitted, our team will review and approve it.</p>
          </div>
        `,
      });
    } catch (emailErr) {
      // Invite creation itself already succeeded — a delivery failure here
      // shouldn't roll that back. Admin can see it was sent to the wrong
      // address and send a fresh one.
      console.error('Failed to send sub-contractor invite email:', emailErr);
    }

    res.status(201).json({ invite: { id: invite.id, email: invite.email, createdAt: invite.createdAt } });
  } catch (err) {
    next(err);
  }
}

/** GET /api/public/sub-contractor-invite/:token — public, no auth. */
async function getSubContractorInvite(req, res, next) {
  try {
    const tokenHash = crypto.createHash('sha256').update(req.params.token).digest('hex');
    const invite = await prisma.subContractorInvite.findUnique({ where: { tokenHash } });
    if (!invite || invite.usedAt) {
      return res.status(400).json({ error: 'This link is invalid or has already been used. Contact Comonn for a new one.' });
    }
    res.json({ email: invite.email });
  } catch (err) {
    next(err);
  }
}

/** POST /api/public/sub-contractor-invite/:token — public, no auth. */
async function submitSubContractorInvite(req, res, next) {
  try {
    const tokenHash = crypto.createHash('sha256').update(req.params.token).digest('hex');
    const invite = await prisma.subContractorInvite.findUnique({ where: { tokenHash } });
    if (!invite || invite.usedAt) {
      return res.status(400).json({ error: 'This link is invalid or has already been used. Contact Comonn for a new one.' });
    }

    const body = req.body;
    for (const field of REQUIRED_FIELDS) {
      if (!body[field]?.trim()) {
        return res.status(400).json({ error: `${field} is required` });
      }
    }

    const subContractor = await prisma.subContractor.create({
      data: {
        name: body.name.trim(),
        businessName: body.businessName.trim(),
        mobile1: body.mobile1.trim(),
        mobile2: body.mobile2.trim(),
        email: body.email.trim(),
        address: body.address.trim(),
        cityTown: body.cityTown.trim(),
        district: body.district.trim(),
        state: body.state.trim(),
        countryCode: body.countryCode.trim(),
        gst: body.gst.trim(),
        reference: body.reference?.trim() || null,
        notes: body.notes?.trim() || null,
        // No createdById — nobody on staff typed this in; see the
        // approved/approvedBy fields for who actually reviewed it.
        createdById: null,
      },
    });
    await prisma.subContractorInvite.update({
      where: { id: invite.id },
      data: { usedAt: new Date(), subContractorId: subContractor.id },
    });

    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listSubContractors,
  createSubContractor,
  getSubContractor,
  updateSubContractor,
  approveSubContractor,
  inviteSubContractor,
  getSubContractorInvite,
  submitSubContractorInvite,
};
