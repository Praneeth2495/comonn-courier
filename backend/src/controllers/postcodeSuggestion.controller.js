const { prisma } = require('../config/db');

const PAGE_SIZE = 50;

/**
 * GET /api/admin/postcode-suggestions?countryCode=&q=&page=
 * Admin-facing CRUD list for the postcode→suburb/state/region/airport
 * autocomplete data (PostcodeSuggestion) — this table backs the sender/
 * receiver address forms' postcode suggestions and is known to be
 * incomplete for some countries (manual entry here is the fix until a
 * better bulk source is bought). Paginated since this table can run into
 * the thousands of rows per country.
 */
async function listPostcodeSuggestions(req, res, next) {
  try {
    const { countryCode, q } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const where = {
      ...(countryCode ? { countryCode: countryCode.trim().toUpperCase() } : {}),
      ...(q ? { OR: [{ postcode: { contains: q.trim(), mode: 'insensitive' } }, { suburb: { contains: q.trim(), mode: 'insensitive' } }] } : {}),
    };
    const [total, suggestions] = await Promise.all([
      prisma.postcodeSuggestion.count({ where }),
      prisma.postcodeSuggestion.findMany({
        where,
        orderBy: [{ countryCode: 'asc' }, { postcode: 'asc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    res.json({ suggestions, total, page, pageSize: PAGE_SIZE });
  } catch (err) {
    next(err);
  }
}

function validateFields({ countryCode, postcode, suburb }) {
  if (!countryCode?.trim() || !postcode?.trim() || !suburb?.trim()) {
    return 'countryCode, postcode and suburb are required';
  }
  return null;
}

/** POST /api/admin/postcode-suggestions */
async function createPostcodeSuggestion(req, res, next) {
  try {
    const { countryCode, postcode, suburb, state, region, airport } = req.body;
    const error = validateFields(req.body);
    if (error) return res.status(400).json({ error });
    const suggestion = await prisma.postcodeSuggestion.create({
      data: {
        countryCode: countryCode.trim().toUpperCase(),
        postcode: postcode.trim(),
        suburb: suburb.trim(),
        state: state?.trim() || null,
        region: region?.trim() || null,
        airport: airport?.trim().toUpperCase() || null,
      },
    });
    res.status(201).json({ suggestion });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/postcode-suggestions/:id */
async function updatePostcodeSuggestion(req, res, next) {
  try {
    const { countryCode, postcode, suburb, state, region, airport } = req.body;
    const data = {};
    if (countryCode !== undefined) data.countryCode = countryCode.trim().toUpperCase();
    if (postcode !== undefined) data.postcode = postcode.trim();
    if (suburb !== undefined) data.suburb = suburb.trim();
    if (state !== undefined) data.state = state.trim() || null;
    if (region !== undefined) data.region = region.trim() || null;
    if (airport !== undefined) data.airport = airport.trim().toUpperCase() || null;
    const suggestion = await prisma.postcodeSuggestion.update({ where: { id: req.params.id }, data });
    res.json({ suggestion });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Entry not found' });
    next(err);
  }
}

/** DELETE /api/admin/postcode-suggestions/:id */
async function deletePostcodeSuggestion(req, res, next) {
  try {
    await prisma.postcodeSuggestion.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Entry not found' });
    next(err);
  }
}

module.exports = {
  listPostcodeSuggestions,
  createPostcodeSuggestion,
  updatePostcodeSuggestion,
  deletePostcodeSuggestion,
};
