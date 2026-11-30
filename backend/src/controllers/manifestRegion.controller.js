const { prisma } = require('../config/db');

/** GET /api/admin/manifest-regions — every destination airport known so far (auto-created on first manifest, or pre-provisioned here). */
async function listManifestRegions(req, res, next) {
  try {
    const regions = await prisma.manifestRegion.findMany({
      orderBy: [{ countryCode: 'asc' }, { name: 'asc' }],
    });
    res.json({ regions });
  } catch (err) {
    next(err);
  }
}

/** POST /api/admin/manifest-regions — pre-provision an airport code before any order reaches it, or to set its real cargo address ahead of time. */
async function createManifestRegion(req, res, next) {
  try {
    const { code, name, countryCode, airportAddress } = req.body;
    if (!code?.trim() || !name?.trim() || !countryCode?.trim() || !airportAddress?.trim()) {
      return res.status(400).json({ error: 'code, name, countryCode and airportAddress are required' });
    }
    const region = await prisma.manifestRegion.create({
      data: {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        countryCode: countryCode.trim().toUpperCase(),
        airportAddress: airportAddress.trim(),
      },
    });
    res.status(201).json({ region });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/admin/manifest-regions/:id */
async function updateManifestRegion(req, res, next) {
  try {
    const { name, countryCode, airportAddress, isActive } = req.body;
    const data = {};
    if (name !== undefined) data.name = name.trim();
    if (countryCode !== undefined) data.countryCode = countryCode.trim().toUpperCase();
    if (airportAddress !== undefined) data.airportAddress = airportAddress.trim();
    if (isActive !== undefined) data.isActive = Boolean(isActive);
    const region = await prisma.manifestRegion.update({ where: { id: req.params.id }, data });
    res.json({ region });
  } catch (err) {
    next(err);
  }
}

/** DELETE /api/admin/manifest-regions/:id */
async function deleteManifestRegion(req, res, next) {
  try {
    await prisma.manifestRegion.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'P2025') return res.status(404).json({ error: 'Airport not found' });
    // Manifests already built against this airport (fromAirportCode is a
    // free string, not a FK, but `regionId` on Manifest IS a real FK) would
    // block the delete with P2003 — surface that as a normal error instead
    // of a 500, same as every other delete-with-dependents in this codebase.
    if (err.code === 'P2003') return res.status(409).json({ error: 'This airport is still linked to existing manifests and cannot be deleted.' });
    next(err);
  }
}

module.exports = { listManifestRegions, createManifestRegion, updateManifestRegion, deleteManifestRegion };
