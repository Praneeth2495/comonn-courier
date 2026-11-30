const { prisma } = require('../config/db');

const PAGE_SIZE = 50;

/**
 * GET /api/admin/postcode-zones?countryCode=&q=&page=
 * Admin-facing CRUD list for the postcode→pricing-Zone mapping
 * (PostcodeZone) — separate table from PostcodeSuggestion (which only
 * carries suburb/state/region/airport, no zone). Drives
 * resolveZoneForDestination/resolveFromZoneForPostcode in pricingEngine.js.
 * Paginated since this table can run into the thousands of rows per country.
 */
async function listPostcodeZones(req, res, next) {
  try {
    const { countryCode, q } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const where = {
      ...(countryCode ? { countryCode: countryCode.trim().toUpperCase() } : {}),
      ...(q ? { postcode: { contains: q.trim(), mode: 'insensitive' } } : {}),
    };
    const [total, entries] = await Promise.all([
      prisma.postcodeZone.count({ where }),
      prisma.postcodeZone.findMany({
        where,
        include: { zone: true },
        orderBy: [{ countryCode: 'asc' }, { postcode: 'asc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
    res.json({ entries, total, page, pageSize: PAGE_SIZE });
  } catch (err) {
    next(err);
  }
}

function validateFields({ countryCode, postcode, zoneId }) {
  if (!countryCode?.trim() || !postcode?.trim() || !zoneId?.trim()) {
    return 'countryCode, postcode and zoneId are required';
  }
  return null;
}

/** POST /api/admin/postcode-zones */
async function createPostcodeZone(req, res, next) {
  try {
    const { countryCode, postcode, zoneId } = req.body;
    const error = validateFields(req.body);
    if (error) return res.status(400).json({ error });
    const entry = await prisma.postcodeZone.create({
      data: { countryCode: countryCode.trim().toUpperCase(), postcode: postcode.trim(), zoneId: zoneId.trim() },
      include: { zone: true },
    });
    res.status(201).json({ entry });
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'A zone mapping for this country/postcode already exists' });
    next(err);
  }
}

/** PATCH /api/admin/postcode-zones/:id — mainly for reassigning zoneId */
async function updatePostcodeZone(req, res, next) {
  try {
    const { countryCode, postcode, zoneId } = req.body;
    const data = {};
    if (countryCode !== undefined) data.countryCode = countryCode.trim().toUpperCase();
    if (postcode !== undefined) data.postcode = postcode.trim();
    if (zoneId !== undefined) data.zoneId = zoneId.trim();
    const entry = await prisma.postcodeZone.update({ where: { id: req.params.id }, data, include: { zone: true } });
    res.json({ entry });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Entry not found' });
    if (err.code === 'P2002') return res.status(409).json({ error: 'A zone mapping for this country/postcode already exists' });
    next(err);
  }
}

/** DELETE /api/admin/postcode-zones/:id */
async function deletePostcodeZone(req, res, next) {
  try {
    await prisma.postcodeZone.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Entry not found' });
    next(err);
  }
}

module.exports = {
  listPostcodeZones,
  createPostcodeZone,
  updatePostcodeZone,
  deletePostcodeZone,
};
