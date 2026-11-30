const { prisma } = require('../config/db');
const { IN_STATE_NAMES } = require('../constants/regions');

/**
 * GET /api/admin/serviceable-states
 * Every India state/UT (from IN_STATE_NAMES), merged with any explicit
 * ServiceableState row — a state with no row is active by default (opt-out
 * model, see schema.prisma's ServiceableState comment), so this always
 * returns the full 36-entry list rather than only the ones an admin has
 * touched.
 */
async function listServiceableStates(req, res, next) {
  try {
    const rows = await prisma.serviceableState.findMany();
    const byState = new Map(rows.map((r) => [r.state, r]));
    const states = Object.entries(IN_STATE_NAMES)
      .map(([code, name]) => ({
        state: code,
        name,
        isActive: byState.get(code)?.isActive ?? true,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ states });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/serviceable-states/:state  { isActive } */
async function setServiceableState(req, res, next) {
  try {
    const { state } = req.params;
    const { isActive } = req.body;
    if (!IN_STATE_NAMES[state]) return res.status(400).json({ error: 'Unrecognized state code' });
    if (typeof isActive !== 'boolean') return res.status(400).json({ error: 'isActive (boolean) is required' });
    const row = await prisma.serviceableState.upsert({
      where: { state },
      update: { isActive },
      create: { state, isActive },
    });
    res.json({ state: { state: row.state, name: IN_STATE_NAMES[state], isActive: row.isActive } });
  } catch (err) {
    next(err);
  }
}

module.exports = { listServiceableStates, setServiceableState };
