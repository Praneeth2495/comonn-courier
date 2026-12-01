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

module.exports = { listSupportCalls };
