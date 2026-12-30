/**
 * One-time onboarding of three new destination countries — Switzerland
 * (CH), Austria (AT), Poland (PL) — as simple single-zone countries,
 * matching the existing Netherlands/France pattern:
 *  - One destination Zone each (no metro/regional tiers).
 *  - One CountryZone mapping each.
 *  - Economy + Express RateCard brackets, same rates as NL/FR (₹3500/₹650
 *    overage, 5-7 days Economy; ₹4000/₹750 overage, 3-5 days Express).
 *  - PostcodeSuggestion + PostcodeZone rows imported from GeoNames'
 *    postal-code export (download.geonames.org/export/zip/<CC>.zip) — the
 *    same open data source already used for NL/SE/FR/ES/IT per
 *    regionNames.js's own comments.
 *
 * Usage: node scripts/add-ch-at-pl.js /path/to/geonames/dir
 *   where the dir contains CH/CH.txt, AT/AT.txt, PL/PL.txt (the raw
 *   tab-separated GeoNames export, one subfolder per country).
 */
const fs = require('fs');
const path = require('path');
const { prisma } = require('../src/config/db');

const COUNTRIES = [
  { code: 'CH', name: 'Switzerland', zoneCode: 'SWITZERLAND_1', zoneName: 'Switzerland 1', airport: 'ZRH' },
  { code: 'AT', name: 'Austria', zoneCode: 'AUSTRIA_1', zoneName: 'Austria 1', airport: 'VIE' },
  { code: 'PL', name: 'Poland', zoneCode: 'POLAND_1', zoneName: 'Poland 1', airport: 'WAW' },
];

// Poland's "NN-NNN" format is granular to street level (~20k distinct full
// codes across ~72k suggestion rows) but the whole country is one pricing
// zone — same reasoning as Portugal's PostcodeZone reduction (see
// pricingEngine.js's extractZoneMatchKey): key PostcodeZone by just the
// 2-digit prefix before the hyphen instead of every full code, since they'd
// all resolve to the same zone anyway. CH/AT's plain 4-digit codes don't
// need this — a few thousand rows each, same scale as existing IT/ZA.
function zoneMatchKey(countryCode, postcode) {
  if (countryCode === 'PL') return postcode.split('-')[0];
  return postcode;
}

function parseGeonamesFile(filePath) {
  const rows = [];
  const text = fs.readFileSync(filePath, 'utf8');
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const cols = line.split('\t');
    const [countryCode, postcode, placeName, admin1] = cols;
    if (!countryCode || !postcode || !placeName) continue;
    rows.push({ countryCode, postcode: postcode.trim(), suburb: placeName.trim(), state: (admin1 || '').trim() || null });
  }
  return rows;
}

async function main() {
  const dataDir = process.argv[2];
  if (!dataDir) throw new Error('Usage: node scripts/add-ch-at-pl.js /path/to/geonames/dir');

  const services = await prisma.service.findMany({ where: { code: { in: ['ECONOMY', 'EXPRESS'] } } });
  const economyId = services.find((s) => s.code === 'ECONOMY').id;
  const expressId = services.find((s) => s.code === 'EXPRESS').id;
  const indiaOriginZone = await prisma.zone.findFirst({ where: { kind: 'origin' } });
  if (!indiaOriginZone) throw new Error('No origin zone found to attach rate cards to.');

  for (const country of COUNTRIES) {
    console.log(`\n=== ${country.name} (${country.code}) ===`);

    const zone = await prisma.zone.upsert({
      where: { code: country.zoneCode },
      update: { name: country.zoneName, kind: 'destination' },
      create: { code: country.zoneCode, name: country.zoneName, kind: 'destination' },
    });
    console.log(`Zone: ${zone.code} (${zone.id})`);

    await prisma.countryZone.upsert({
      where: { countryCode: country.code },
      update: { countryName: country.name, zoneId: zone.id },
      create: { countryCode: country.code, countryName: country.name, zoneId: zone.id },
    });
    console.log(`CountryZone: ${country.code} -> ${zone.code}`);

    const existingRates = await prisma.rateCard.findMany({ where: { zoneId: zone.id } });
    const rateBrackets = [
      { serviceId: economyId, basePrice: 3500, perKgOverage: 650, transitDaysMin: 5, transitDaysMax: 7 },
      { serviceId: expressId, basePrice: 4000, perKgOverage: 750, transitDaysMin: 3, transitDaysMax: 5 },
    ];
    for (const bracket of rateBrackets) {
      const already = existingRates.find((r) => r.serviceId === bracket.serviceId);
      if (already) {
        console.log(`Rate card already exists for service ${bracket.serviceId} on ${zone.code}, skipping.`);
        continue;
      }
      await prisma.rateCard.create({
        data: {
          serviceId: bracket.serviceId,
          zoneId: zone.id,
          fromZoneId: indiaOriginZone.id,
          weightFromKg: 1,
          weightToKg: 5,
          basePrice: bracket.basePrice,
          perKgOverage: bracket.perKgOverage,
          currency: 'INR',
          transitDaysMin: bracket.transitDaysMin,
          transitDaysMax: bracket.transitDaysMax,
        },
      });
    }
    console.log(`Rate cards: Economy ₹3500+₹650/kg (5-7d), Express ₹4000+₹750/kg (3-5d)`);

    // Postcode data
    const filePath = path.join(dataDir, country.code, `${country.code}.txt`);
    const rows = parseGeonamesFile(filePath);
    console.log(`GeoNames rows parsed: ${rows.length}`);

    const suggestions = rows.map((r) => ({
      countryCode: r.countryCode,
      postcode: r.postcode,
      suburb: r.suburb,
      state: r.state,
      region: null,
      airport: country.airport,
    }));
    await prisma.postcodeSuggestion.deleteMany({ where: { countryCode: country.code } });
    const SUG_BATCH = 2000;
    for (let i = 0; i < suggestions.length; i += SUG_BATCH) {
      await prisma.postcodeSuggestion.createMany({ data: suggestions.slice(i, i + SUG_BATCH) });
      process.stdout.write(`\rSuggestions imported ${Math.min(i + SUG_BATCH, suggestions.length)}/${suggestions.length}`);
    }
    console.log('');

    const uniqueKeys = new Set();
    const zoneRows = [];
    for (const r of rows) {
      const key = zoneMatchKey(r.countryCode, r.postcode);
      if (uniqueKeys.has(key)) continue;
      uniqueKeys.add(key);
      zoneRows.push({ countryCode: r.countryCode, postcode: key, zoneId: zone.id });
    }
    await prisma.postcodeZone.deleteMany({ where: { countryCode: country.code } });
    const ZONE_BATCH = 2000;
    for (let i = 0; i < zoneRows.length; i += ZONE_BATCH) {
      await prisma.postcodeZone.createMany({ data: zoneRows.slice(i, i + ZONE_BATCH), skipDuplicates: true });
      process.stdout.write(`\rZone rows imported ${Math.min(i + ZONE_BATCH, zoneRows.length)}/${zoneRows.length}`);
    }
    console.log('');
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
