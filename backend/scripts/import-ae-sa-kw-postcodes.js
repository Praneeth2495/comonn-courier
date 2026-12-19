// One-off improvement of the AE/SA/KW destination-area picker data —
// see backend/scripts/data/{ae-areas,sa-postcode-suggestions,kw-postal-codes}.json
// for provenance/licensing notes on each source.
//
// AE: replaces the 7 Emirate-only rows with 406 real neighborhood/community
//     names per Emirate (still a picker, not a real postcode — UAE has no
//     postal code system at all).
// SA: replaces the 31 flat city rows with 3,723 real districts (CC0-licensed
//     SPL National Address data) — postcode=district, suburb=city,
//     state=region, giving three-level disambiguation instead of one.
// KW: rows are left exactly as-is (still an area-name picker, so existing
//     search/display behavior is unchanged) — this only fills in the
//     previously-unused `region` column with a real 5-digit postal code
//     compiled from secondary sources (no official bulk dataset exists),
//     for backend/label use. sourceConfidence is folded into the value as
//     a trailing marker so it's visible to whoever reviews this data later,
//     without needing a schema change for one country's caveat.
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const aeAreas = require('./data/ae-areas.json');
const saDistricts = require('./data/sa-postcode-suggestions.json');
const kwCodes = require('./data/kw-postal-codes.json');

async function replaceCountry(countryCode, rows) {
  const { count: deleted } = await prisma.postcodeSuggestion.deleteMany({ where: { countryCode } });
  const { count: created } = await prisma.postcodeSuggestion.createMany({
    data: rows.map((r) => ({ countryCode, postcode: r.postcode, suburb: r.suburb, state: r.state })),
  });
  console.log(`${countryCode}: deleted ${deleted} old rows, inserted ${created} new rows`);
}

async function updateKuwaitRegions() {
  const rows = await prisma.postcodeSuggestion.findMany({ where: { countryCode: 'KW' }, select: { id: true, suburb: true } });
  const byArea = new Map(rows.map((r) => [r.suburb, r.id]));
  let updated = 0;
  for (const entry of kwCodes) {
    const id = byArea.get(entry.areaName);
    if (!id) {
      console.warn(`KW: no matching row for "${entry.areaName}", skipped`);
      continue;
    }
    const region = entry.sourceConfidence === 'medium' ? `${entry.postalCode} (unverified)` : entry.postalCode;
    await prisma.postcodeSuggestion.update({ where: { id }, data: { region } });
    updated += 1;
  }
  console.log(`KW: updated ${updated}/${kwCodes.length} rows with a real postal code in \`region\``);
}

async function main() {
  // Strip the SPL dataset's literal " Dist."/"Dist." suffix (e.g. "Ad Dabab
  // Dist." -> "Ad Dabab") — prefix-matching still works either way, but the
  // dropdown reads a lot cleaner without it.
  const cleanedSa = saDistricts.map((r) => ({ ...r, postcode: r.postcode.replace(/\s*Dist\.?$/i, '').trim() }));

  await replaceCountry('AE', aeAreas);
  await replaceCountry('SA', cleanedSa);
  await updateKuwaitRegions();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
