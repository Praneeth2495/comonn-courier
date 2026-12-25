const { prisma } = require('../config/db');

/**
 * GET /api/admin/support-calls — every voice-agent call, ESCALATED ones
 * first (then newest first within each group) so staff see what needs
 * follow-up before the already-resolved history — same "surface what
 * needs attention" convention as WhatsappInboxPanel's needsReply sorting.
 */
async function listSupportCalls(req, res, next) {
  try {
    const calls = await prisma.supportCall.findMany({
      orderBy: [{ createdAt: 'desc' }],
      include: { order: { select: { id: true, orderNumber: true } } },
      take: 200,
    });
    calls.sort((a, b) => (a.status === 'ESCALATED') === (b.status === 'ESCALATED') ? 0 : a.status === 'ESCALATED' ? -1 : 1);
    res.json({ calls });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/admin/support-calls/escalated-count — same "lightweight,
 * polled continuously from the sidebar badge regardless of which tab is
 * open" reasoning as WhatsApp's own unread-count endpoint — a plain count
 * query instead of reusing listSupportCalls' full transcript payload.
 */
async function getEscalatedCount(req, res, next) {
  try {
    const count = await prisma.supportCall.count({ where: { status: 'ESCALATED' } });
    res.json({ count });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/admin/support-calls/:id/resolve — staff manually clearing an
 * ESCALATED call's orange dot from the panel. Doesn't touch
 * escalationReason (the agent's own original reason for escalating stays
 * visible), just flips status back to RESOLVED and records who did it and
 * an optional note, same "who closed this out and why" pattern a human
 * reviewer would want on any escalation queue.
 */
async function resolveSupportCall(req, res, next) {
  try {
    const staff = await prisma.user.findUnique({ where: { id: req.user.id }, select: { fullName: true } });
    const call = await prisma.supportCall.update({
      where: { id: req.params.id },
      data: {
        status: 'RESOLVED',
        resolvedByName: staff?.fullName || req.user.email,
        resolvedAt: new Date(),
        resolutionNote: req.body.note?.trim() || null,
      },
    });
    res.json({ call });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Call not found' });
    next(err);
  }
}

module.exports = { listSupportCalls, resolveSupportCall, getEscalatedCount };
