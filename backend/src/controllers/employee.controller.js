const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { prisma } = require('../config/db');
const { issuePasswordSetToken, passwordSetUrl } = require('../services/accountProvisioning');
const { sendEmail } = require('../services/emailService');
const { generateEmployeeId } = require('../utils/employeeId');

const uploadIdProofs = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).fields([
  { name: 'idProofFile', maxCount: 1 },
  { name: 'idProofFile2', maxCount: 1 },
]);

const ONBOARDING_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // employee may need days to gather ID documents

async function issueOnboardingToken(userId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  await prisma.employeeOnboardingToken.create({
    data: { userId, tokenHash, expiresAt: new Date(Date.now() + ONBOARDING_TOKEN_TTL_MS) },
  });
  return rawToken;
}

function onboardingInviteUrl(rawToken) {
  const base = (process.env.CLIENT_ORIGIN || 'https://www.comonn.in').split(',')[0].trim();
  return `${base}/onboarding-details?token=${rawToken}`;
}

// isEdit: true when this is going to an employee who's already APPROVED
// and active (see resendOnboardingInvite) — their account already works,
// this link just lets them update their on-file details, not "join" or
// wait on a first-time approval. Always false for inviteEmployee/a fresh
// INVITED or SUBMITTED-but-unapproved resend, which are genuinely still
// first-time onboarding.
async function sendOnboardingInviteEmail(user, rawToken, isEdit = false) {
  try {
    await sendEmail({
      to: user.email,
      from: 'Comonn Accounts <accounts@comonn.in>',
      subject: isEdit ? 'Update your Comonn details' : 'Complete your Comonn onboarding details',
      html: isEdit ? `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#171C2C;">
          <h2 style="color:#0E1B3D;margin-bottom:8px;">Hi ${user.fullName},</h2>
          <p style="font-size:13.5px;color:#5B6478;line-height:1.6;">An admin has asked you to review and update your onboarding details — address, ID proof, and/or bank details — using the link below.</p>
          <p style="margin:22px 0;"><a href="${onboardingInviteUrl(rawToken)}" style="background:#FF5A36;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">Update my details →</a></p>
          <p style="font-size:12px;color:#8A93A6;">This link expires in 7 days. Your account stays active throughout — submitting just saves your changes.</p>
        </div>
      ` : `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#171C2C;">
          <h2 style="color:#0E1B3D;margin-bottom:8px;">Welcome to Comonn, ${user.fullName}!</h2>
          <p style="font-size:13.5px;color:#5B6478;line-height:1.6;">You've been invited to join as ${user.role === 'DRIVER' ? 'a rider' : 'a staff member'}. Please fill in your onboarding details — address, ID proof, and bank details — using the link below.</p>
          <p style="margin:22px 0;"><a href="${onboardingInviteUrl(rawToken)}" style="background:#FF5A36;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">Fill my details →</a></p>
          <p style="font-size:12px;color:#8A93A6;">This link expires in 7 days. Once submitted, an admin will review and approve your account before you can log in.</p>
        </div>
      `,
    });
  } catch (emailErr) {
    // Invite creation itself already succeeded — a delivery failure here
    // shouldn't roll that back. Admin can use "Resend link" instead.
    console.error('Failed to send onboarding invite email:', emailErr);
  }
}

async function sendWelcomeEmail(user) {
  const rawToken = await issuePasswordSetToken(user.id);
  try {
    await sendEmail({
      to: user.email,
      from: 'Comonn Accounts <accounts@comonn.in>',
      subject: 'Welcome to Comonn — set up your account',
      html: `
        <div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#171C2C;">
          <h2 style="color:#0E1B3D;margin-bottom:8px;">Welcome to Comonn, ${user.fullName}!</h2>
          <p style="font-size:13.5px;color:#5B6478;line-height:1.6;">Your account is approved and ready. Click below to set your password and get started.</p>
          <p style="margin:22px 0;"><a href="${passwordSetUrl(rawToken)}" style="background:#FF5A36;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">Set up my password →</a></p>
          <p style="font-size:12px;color:#8A93A6;">This link expires in 24 hours.</p>
        </div>
      `,
    });
  } catch (emailErr) {
    console.error('Failed to send employee welcome email:', emailErr);
  }
}

// idProofFileData/idProofFileData2 are never included in list/detail JSON
// responses — same care as PartyInvoice's attachmentData omission — served
// separately via downloadIdProof/downloadIdProof2.
function toEmployeeResponse(user) {
  const profile = user.employeeProfile;
  const { idProofFileData, idProofFileData2, approvedBy, terminatedBy, ctcComponents, ...profileRest } = profile || {};
  // Termination overrides the normal INVITED/SUBMITTED/APPROVED progression
  // — once terminated, that's the terminal state regardless of how far
  // onboarding got.
  const status = profile?.terminatedAt ? profile.terminationType
    : profile?.approvedAt ? 'APPROVED' : profile?.detailsSubmittedAt ? 'SUBMITTED' : profile ? 'INVITED' : null;
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isActive: user.isActive,
    driverRegion: user.driverRegion,
    createdAt: user.createdAt,
    profile: profile ? {
      ...profileRest,
      hasIdProofFile: Boolean(idProofFileData),
      hasIdProofFile2: Boolean(idProofFileData2),
      approvedByName: approvedBy?.fullName || null,
      terminatedByName: terminatedBy?.fullName || null,
      ctcComponents: (ctcComponents || []).map((c) => ({ id: c.id, name: c.name, amount: c.amount })),
      status,
    } : null,
  };
}

const EMPLOYEE_INCLUDE = {
  employeeProfile: {
    include: {
      approvedBy: { select: { fullName: true } },
      terminatedBy: { select: { fullName: true } },
      hub: { select: { name: true } },
      ctcComponents: { orderBy: { createdAt: 'asc' } },
    },
  },
};

/**
 * GET /api/admin/employees?q=&excludeInvited=1 — every STAFF/DRIVER account
 * with its onboarding profile, if any. `q` (same shape as the Customers
 * search — see customer.controller.js) filters by name/email/phone, case-
 * insensitive substring, server-side. `excludeInvited` drops anyone still
 * sitting at the bare INVITED status (link sent, nothing filled in yet) —
 * the Staff → Directory tab passes this so a just-invited employee only
 * shows up in Onboarding until they've actually submitted their details;
 * Onboarding itself omits the flag since it needs to manage every stage,
 * invited included.
 */
async function listEmployees(req, res, next) {
  try {
    const { q, excludeInvited } = req.query;
    const where = { role: { in: ['STAFF', 'DRIVER'] } };
    // "INVITED" (to exclude) means a profile exists but neither
    // approvedAt nor detailsSubmittedAt is set yet — checking only
    // detailsSubmittedAt would also hide an admin-direct-created employee
    // (createEmployee approves immediately but never sets
    // detailsSubmittedAt, since that field is only ever written by the
    // self-submission link flow) even though they're fully APPROVED.
    const notInvited = [
      { employeeProfile: null },
      { employeeProfile: { approvedAt: { not: null } } },
      { employeeProfile: { detailsSubmittedAt: { not: null } } },
    ];
    if (q && q.trim()) {
      const term = q.trim();
      const searchOr = [
        { fullName: { contains: term, mode: 'insensitive' } },
        { email: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term, mode: 'insensitive' } },
      ];
      if (excludeInvited) where.AND = [{ OR: notInvited }, { OR: searchOr }];
      else where.OR = searchOr;
    } else if (excludeInvited) {
      where.OR = notInvited;
    }
    const users = await prisma.user.findMany({
      where,
      include: EMPLOYEE_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    res.json({ employees: users.map(toEmployeeResponse) });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/employees/:id */
async function getEmployee(req, res, next) {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id }, include: EMPLOYEE_INCLUDE });
    if (!user) return res.status(404).json({ error: 'Employee not found' });
    res.json({ employee: toEmployeeResponse(user) });
  } catch (err) {
    next(err);
  }
}

// Admin-settable fields, used by the full one-sitting createEmployee/
// updateEmployee forms. Deliberately separate from
// employeeFillableFieldsFromBody below — an employee's self-fill submission
// must never blank these out just because its own form doesn't include them.
function profileFieldsFromBody(body) {
  return {
    companyEmail: body.companyEmail?.trim() || null,
    designation: body.designation?.trim() || null,
    department: body.department?.trim() || null,
    dateOfJoining: body.dateOfJoining ? new Date(body.dateOfJoining) : null,
    hubId: body.hubId?.trim() || null,
    salaryAmount: body.salaryAmount !== undefined && body.salaryAmount !== '' ? Number(body.salaryAmount) : null,
    healthInsuranceNumber: body.healthInsuranceNumber?.trim() || null,
    healthInsuranceProvider: body.healthInsuranceProvider?.trim() || null,
    healthInsuranceAmountMonth: body.healthInsuranceAmountMonth !== undefined && body.healthInsuranceAmountMonth !== '' ? Number(body.healthInsuranceAmountMonth) : null,
    termInsuranceNumber: body.termInsuranceNumber?.trim() || null,
    termInsuranceProvider: body.termInsuranceProvider?.trim() || null,
    termInsuranceAmountMonth: body.termInsuranceAmountMonth !== undefined && body.termInsuranceAmountMonth !== '' ? Number(body.termInsuranceAmountMonth) : null,
    ...employeeFillableFieldsFromBody(body),
  };
}

// The subset of EmployeeProfile fields an employee fills in themselves via
// the emailed onboarding-details link — no designation/department/
// dateOfJoining, those are admin-decided.
function employeeFillableFieldsFromBody(body) {
  return {
    addressLine1: body.addressLine1?.trim() || null,
    addressLine2: body.addressLine2?.trim() || null,
    city: body.city?.trim() || null,
    state: body.state?.trim() || null,
    postcode: body.postcode?.trim() || null,
    emergencyContactName: body.emergencyContactName?.trim() || null,
    emergencyContactRelation: body.emergencyContactRelation?.trim() || null,
    emergencyContactPhone: body.emergencyContactPhone?.trim() || null,
    idProofType: body.idProofType?.trim() || null,
    idProofNumber: body.idProofNumber?.trim() || null,
    idProofType2: body.idProofType2?.trim() || null,
    idProofNumber2: body.idProofNumber2?.trim() || null,
    bankAccountName: body.bankAccountName?.trim() || null,
    bankAccountNumber: body.bankAccountNumber?.trim() || null,
    bankIfsc: body.bankIfsc?.trim() || null,
    bankName: body.bankName?.trim() || null,
  };
}

// CTC rows arrive as a JSON string (FormData has no native array support —
// same reasoning as any other multipart endpoint that needs structured
// data alongside file fields). Silently drops rows missing a name or a
// valid positive amount rather than erroring, since the form lets the
// admin add a blank row and not fill it in before saving.
function ctcComponentsFromBody(body) {
  if (!body.ctcComponents) return [];
  let rows;
  try {
    rows = JSON.parse(body.ctcComponents);
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => ({ name: String(r?.name || '').trim(), amount: Number(r?.amount) }))
    .filter((r) => r.name && Number.isFinite(r.amount) && r.amount > 0);
}

// Full replace-all on every onboarding save — same approach as the rest of
// this form (e.g. idProofType/bankAccountNumber are overwritten wholesale,
// not merged), simpler than diffing which rows changed and avoids stale
// rows surviving a delete-in-the-form that the admin forgot to also
// delete server-side.
async function syncCtcComponents(employeeProfileId, rows) {
  await prisma.employeeCtcComponent.deleteMany({ where: { employeeProfileId } });
  if (rows.length) {
    await prisma.employeeCtcComponent.createMany({
      data: rows.map((r) => ({ employeeProfileId, name: r.name, amount: r.amount })),
    });
  }
}

function applyIdProofFiles(profileData, files) {
  const file1 = files?.idProofFile?.[0];
  const file2 = files?.idProofFile2?.[0];
  if (file1) {
    profileData.idProofFileName = file1.originalname;
    profileData.idProofFileMime = file1.mimetype;
    profileData.idProofFileData = file1.buffer;
  }
  if (file2) {
    profileData.idProofFileName2 = file2.originalname;
    profileData.idProofFileMime2 = file2.mimetype;
    profileData.idProofFileData2 = file2.buffer;
  }
}

/**
 * POST /api/admin/employees (multipart/form-data, optional `idProofFile`/
 * `idProofFile2`)
 * Creates the login account itself — STAFF or DRIVER, chosen by the admin
 * filling this form — and the onboarding profile in one step, so a new
 * hire doesn't need to self-register first and get manually promoted.
 * Admin filled every field directly, so it's approved immediately (no
 * separate review step — that's only needed for the invite-link path where
 * the employee self-reports their own details).
 */
async function createEmployee(req, res, next) {
  uploadIdProofs(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });
    try {
      const { fullName, email, phone, role } = req.body;
      if (!fullName?.trim() || !email?.trim() || !['STAFF', 'DRIVER'].includes(role)) {
        return res.status(400).json({ error: 'fullName, email and a role of STAFF or DRIVER are required' });
      }
      const normalizedEmail = email.toLowerCase().trim();
      const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existing) return res.status(409).json({ error: 'An account with this email already exists' });
      if (!req.files?.idProofFile2?.[0]) return res.status(400).json({ error: 'ID document 2 is required' });

      // An admin can type a specific Employee ID instead of accepting the
      // next auto-generated one (e.g. to match a legacy ID from before this
      // field existed) — checked up front, before the User row exists, so a
      // clash doesn't leave an orphaned account behind.
      const requestedEmployeeId = req.body.employeeId?.trim() || null;
      if (requestedEmployeeId) {
        const clash = await prisma.employeeProfile.findUnique({ where: { employeeId: requestedEmployeeId } });
        if (clash) return res.status(409).json({ error: 'That Employee ID is already in use.' });
      }

      const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 12);
      const user = await prisma.user.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          fullName: fullName.trim(),
          phone: phone?.trim() || null,
          role,
        },
      });

      const profileData = profileFieldsFromBody(req.body);
      applyIdProofFiles(profileData, req.files);
      const employeeId = requestedEmployeeId || await generateEmployeeId();
      const profile = await prisma.employeeProfile.create({
        data: {
          userId: user.id,
          employeeId,
          ...profileData,
          approvedAt: new Date(),
          approvedById: req.user.id,
        },
      });
      await syncCtcComponents(profile.id, ctcComponentsFromBody(req.body));

      await sendWelcomeEmail(user);

      const full = await prisma.user.findUnique({ where: { id: user.id }, include: EMPLOYEE_INCLUDE });
      res.status(201).json({ employee: toEmployeeResponse(full) });
    } catch (err) {
      next(err);
    }
  });
}

/** PATCH /api/admin/employees/:id (multipart/form-data, optional new `idProofFile`/`idProofFile2`) */
async function updateEmployee(req, res, next) {
  uploadIdProofs(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });
    try {
      const existing = await prisma.user.findUnique({ where: { id: req.params.id }, include: EMPLOYEE_INCLUDE });
      if (!existing) return res.status(404).json({ error: 'Employee not found' });
      if (!req.files?.idProofFile2?.[0] && !existing.employeeProfile?.idProofFileData2) {
        return res.status(400).json({ error: 'ID document 2 is required' });
      }

      const { fullName, phone } = req.body;
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          fullName: fullName !== undefined ? fullName.trim() : undefined,
          phone: phone !== undefined ? (phone.trim() || null) : undefined,
        },
      });

      const profileData = profileFieldsFromBody(req.body);
      applyIdProofFiles(profileData, req.files);

      // undefined = field wasn't sent, leave the stored value alone; null =
      // sent blank, explicitly clear it; a string = admin set/changed it.
      let employeeId;
      if (req.body.employeeId !== undefined) {
        employeeId = req.body.employeeId.trim() || null;
        if (employeeId && employeeId !== existing.employeeProfile?.employeeId) {
          const clash = await prisma.employeeProfile.findUnique({ where: { employeeId } });
          if (clash) return res.status(409).json({ error: 'That Employee ID is already in use.' });
        }
      }

      const profile = await prisma.employeeProfile.upsert({
        where: { userId: existing.id },
        update: { ...profileData, employeeId },
        create: { userId: existing.id, ...profileData, employeeId: employeeId || await generateEmployeeId(), approvedAt: new Date(), approvedById: req.user.id },
      });
      await syncCtcComponents(profile.id, ctcComponentsFromBody(req.body));

      const full = await prisma.user.findUnique({ where: { id: existing.id }, include: EMPLOYEE_INCLUDE });
      res.json({ employee: toEmployeeResponse(full) });
    } catch (err) {
      next(err);
    }
  });
}

const TERMINATION_TYPES = ['TERMINATED', 'QUIT'];

/**
 * PATCH /api/admin/employees/:id/terminate — { type: 'TERMINATED'|'QUIT',
 * reason } — Onboarding tab's "Terminate / Quit" action. Also flips
 * User.isActive false, which is the only thing listEmployeesForSalaryRoster
 * (partyInvoice.controller.js) checks to drop someone off the Salary
 * roster, so this takes effect there immediately without any extra wiring.
 */
async function terminateEmployee(req, res, next) {
  try {
    const { type, reason } = req.body;
    if (!TERMINATION_TYPES.includes(type)) {
      return res.status(400).json({ error: 'type must be TERMINATED or QUIT' });
    }
    if (!reason?.trim()) {
      return res.status(400).json({ error: 'A reason is required' });
    }
    const user = await prisma.user.findUnique({ where: { id: req.params.id }, include: { employeeProfile: true } });
    if (!user || !user.employeeProfile) return res.status(404).json({ error: 'Employee not found' });
    if (user.employeeProfile.terminatedAt) return res.status(409).json({ error: 'This employee is already marked as terminated/quit' });

    await prisma.$transaction([
      prisma.employeeProfile.update({
        where: { userId: user.id },
        data: { terminationType: type, terminationReason: reason.trim(), terminatedAt: new Date(), terminatedById: req.user.id },
      }),
      prisma.user.update({ where: { id: user.id }, data: { isActive: false } }),
    ]);

    const full = await prisma.user.findUnique({ where: { id: user.id }, include: EMPLOYEE_INCLUDE });
    res.json({ employee: toEmployeeResponse(full) });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/employees/invite — the Onboarding page's "Share to
 * employee" action. Admin enters only the basics (name, email, role,
 * optionally designation/department); the account is created right away
 * but with no usable password yet — the employee fills in the rest of
 * their own details via an emailed one-time link, and can't actually log
 * in until an admin reviews and approves (see approveEmployee).
 */
async function inviteEmployee(req, res, next) {
  try {
    const { fullName, email, phone, role, designation, department } = req.body;
    if (!fullName?.trim() || !email?.trim() || !['STAFF', 'DRIVER'].includes(role)) {
      return res.status(400).json({ error: 'fullName, email and a role of STAFF or DRIVER are required' });
    }
    const normalizedEmail = email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) return res.status(409).json({ error: 'An account with this email already exists' });

    const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 12);
    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        fullName: fullName.trim(),
        phone: phone?.trim() || null,
        role,
      },
    });

    await prisma.employeeProfile.create({
      data: {
        userId: user.id,
        employeeId: await generateEmployeeId(),
        designation: designation?.trim() || null,
        department: department?.trim() || null,
      },
    });

    const rawToken = await issueOnboardingToken(user.id);
    await sendOnboardingInviteEmail(user, rawToken);

    const full = await prisma.user.findUnique({ where: { id: user.id }, include: EMPLOYEE_INCLUDE });
    res.status(201).json({ employee: toEmployeeResponse(full) });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/employees/:id/resend-invite — a fresh link. Two cases:
 * the employee hasn't been approved yet (first one expired or was lost —
 * same as before), or they're already APPROVED and active, and this just
 * lets them go back in and edit/add to their on-file details (e.g. a
 * missed ID proof, updated bank account) without touching their account's
 * active status at all — submitting through the link only updates
 * EmployeeProfile fields, it never re-triggers approval.
 */
async function resendOnboardingInvite(req, res, next) {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id }, include: { employeeProfile: true } });
    if (!user || !user.employeeProfile) return res.status(404).json({ error: 'Employee not found' });

    const rawToken = await issueOnboardingToken(user.id);
    await sendOnboardingInviteEmail(user, rawToken, !!user.employeeProfile.approvedAt);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/admin/employees/:id/approve — ADMIN reviews the details an
 * invited employee submitted and approves them. This is the moment the
 * account actually becomes usable: it's what triggers the password-set
 * welcome email, same as the one-sitting createEmployee flow gets
 * immediately at creation.
 */
async function approveEmployee(req, res, next) {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.params.id }, include: { employeeProfile: true } });
    if (!user || !user.employeeProfile) return res.status(404).json({ error: 'Employee not found' });
    if (user.employeeProfile.approvedAt) return res.status(409).json({ error: 'Already approved' });

    await prisma.employeeProfile.update({
      where: { userId: user.id },
      data: { approvedAt: new Date(), approvedById: req.user.id },
    });
    await sendWelcomeEmail(user);

    const full = await prisma.user.findUnique({ where: { id: user.id }, include: EMPLOYEE_INCLUDE });
    res.json({ employee: toEmployeeResponse(full) });
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/employees/:id/id-proof — streams the first uploaded ID document. */
async function downloadIdProof(req, res, next) {
  try {
    const profile = await prisma.employeeProfile.findUnique({ where: { userId: req.params.id } });
    if (!profile?.idProofFileData) return res.status(404).json({ error: 'No ID proof document on file' });
    res.setHeader('Content-Type', profile.idProofFileMime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${profile.idProofFileName || 'id-proof'}"`);
    res.send(profile.idProofFileData);
  } catch (err) {
    next(err);
  }
}

/** GET /api/admin/employees/:id/id-proof-2 — streams the second uploaded ID document. */
async function downloadIdProof2(req, res, next) {
  try {
    const profile = await prisma.employeeProfile.findUnique({ where: { userId: req.params.id } });
    if (!profile?.idProofFileData2) return res.status(404).json({ error: 'No second ID proof document on file' });
    res.setHeader('Content-Type', profile.idProofFileMime2 || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${profile.idProofFileName2 || 'id-proof-2'}"`);
    res.send(profile.idProofFileData2);
  } catch (err) {
    next(err);
  }
}

const STAFF_LEAVE_TYPES = ['SICK', 'CASUAL', 'EARNED', 'UNPAID', 'OTHER'];

/** GET /api/admin/employees/:id/leaves — the Staff directory's "Leaves" log, newest-first. */
async function listStaffLeaves(req, res, next) {
  try {
    const leaves = await prisma.staffLeave.findMany({
      where: { userId: req.params.id },
      include: { createdBy: { select: { fullName: true } } },
      orderBy: { startDate: 'desc' },
    });
    res.json({ leaves });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/employees/:id/leaves — { type, startDate, endDate, note } — a logged entry, not a request/approval workflow (see StaffLeave's own comment). */
async function createStaffLeave(req, res, next) {
  try {
    const { type, startDate, endDate, note } = req.body;
    if (!type || !startDate || !endDate) {
      return res.status(400).json({ error: 'type, startDate and endDate are required' });
    }
    if (!STAFF_LEAVE_TYPES.includes(type)) {
      return res.status(400).json({ error: 'Invalid leave type' });
    }
    const start = new Date(startDate);
    const end = new Date(endDate);
    if (end < start) return res.status(400).json({ error: 'endDate cannot be before startDate' });

    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user) return res.status(404).json({ error: 'Employee not found' });

    const leave = await prisma.staffLeave.create({
      data: { userId: req.params.id, type, startDate: start, endDate: end, note: note?.trim() || null, createdById: req.user.id },
      include: { createdBy: { select: { fullName: true } } },
    });
    res.status(201).json({ leave });
  } catch (err) {
    next(err);
  }
}

// --- Public, token-gated: the employee's own onboarding-details form ---
// No requireAuth — the employee has no usable password yet (see
// approveEmployee) — the unguessable token itself is the only gate, same
// trust model as /api/auth/set-password.

/** GET /api/onboarding-invite/:token */
async function getOnboardingInvite(req, res, next) {
  try {
    const tokenHash = crypto.createHash('sha256').update(req.params.token).digest('hex');
    const record = await prisma.employeeOnboardingToken.findUnique({ where: { tokenHash } });
    if (!record || record.usedAt || record.expiresAt < new Date()) {
      return res.status(400).json({ error: 'This link is invalid or has expired. Contact your admin for a new one.' });
    }
    const user = await prisma.user.findUnique({ where: { id: record.userId }, include: { employeeProfile: true } });
    if (!user) return res.status(404).json({ error: 'Account not found' });
    const p = user.employeeProfile;
    // isEdit (already APPROVED, reusing this link to update on-file
    // details — see resendOnboardingInvite) vs a genuinely blank
    // first-time form: the frontend needs both to know which copy to show
    // AND to pre-fill the form with existing values, since submitting
    // writes every one of these fields (blank -> null), which would
    // silently wipe an approved employee's real data if the form started
    // empty instead of pre-filled.
    res.json({
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      role: user.role,
      designation: p?.designation || null,
      department: p?.department || null,
      isEdit: !!p?.approvedAt,
      profile: p ? {
        addressLine1: p.addressLine1, addressLine2: p.addressLine2, city: p.city, state: p.state, postcode: p.postcode,
        emergencyContactName: p.emergencyContactName, emergencyContactRelation: p.emergencyContactRelation, emergencyContactPhone: p.emergencyContactPhone,
        idProofType: p.idProofType, idProofNumber: p.idProofNumber, idProofType2: p.idProofType2, idProofNumber2: p.idProofNumber2,
        bankAccountName: p.bankAccountName, bankAccountNumber: p.bankAccountNumber, bankIfsc: p.bankIfsc, bankName: p.bankName,
      } : null,
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/onboarding-invite/:token (multipart/form-data, optional `idProofFile`/`idProofFile2`) */
async function submitOnboardingInvite(req, res, next) {
  uploadIdProofs(req, res, async (uploadErr) => {
    if (uploadErr) return res.status(400).json({ error: uploadErr.message });
    try {
      const tokenHash = crypto.createHash('sha256').update(req.params.token).digest('hex');
      const record = await prisma.employeeOnboardingToken.findUnique({ where: { tokenHash } });
      if (!record || record.usedAt || record.expiresAt < new Date()) {
        return res.status(400).json({ error: 'This link is invalid or has expired. Contact your admin for a new one.' });
      }

      const profileData = employeeFillableFieldsFromBody(req.body);

      // Mirrors OnboardingDetails.jsx's `required` attributes — enforced
      // here too since this is a public, token-gated endpoint any client
      // could POST to directly, bypassing the form's own validation.
      const REQUIRED_FIELDS = [
        'addressLine1', 'city', 'state', 'postcode',
        'emergencyContactName', 'emergencyContactRelation', 'emergencyContactPhone',
        'idProofType', 'idProofNumber', 'idProofType2', 'idProofNumber2',
        'bankAccountName', 'bankAccountNumber', 'bankIfsc', 'bankName',
      ];
      const missing = REQUIRED_FIELDS.filter((key) => !profileData[key]);
      if (missing.length) {
        return res.status(400).json({ error: `Please fill in: ${missing.join(', ')}` });
      }

      // ID documents: required on the initial submission, but not forced
      // again on a later edit if one's already on file (see the isEdit
      // comment on getOnboardingInvite above — same reasoning).
      const existing = await prisma.employeeProfile.findUnique({
        where: { userId: record.userId },
        select: { approvedAt: true, idProofFileData: true, idProofFileData2: true },
      });
      const isEdit = !!existing?.approvedAt;
      if (!isEdit) {
        if (!req.files?.idProofFile?.[0] && !existing?.idProofFileData) {
          return res.status(400).json({ error: 'Please attach your first ID proof document.' });
        }
        if (!req.files?.idProofFile2?.[0] && !existing?.idProofFileData2) {
          return res.status(400).json({ error: 'Please attach your second ID proof document.' });
        }
      }

      applyIdProofFiles(profileData, req.files);
      profileData.detailsSubmittedAt = new Date();

      const { phone } = req.body;
      await prisma.$transaction([
        prisma.employeeProfile.update({ where: { userId: record.userId }, data: profileData }),
        ...(phone !== undefined ? [prisma.user.update({ where: { id: record.userId }, data: { phone: phone.trim() || null } })] : []),
        prisma.employeeOnboardingToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      ]);

      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });
}

module.exports = {
  listEmployees,
  getEmployee,
  createEmployee,
  updateEmployee,
  inviteEmployee,
  resendOnboardingInvite,
  approveEmployee,
  terminateEmployee,
  downloadIdProof,
  downloadIdProof2,
  listStaffLeaves,
  createStaffLeave,
  getOnboardingInvite,
  submitOnboardingInvite,
};
