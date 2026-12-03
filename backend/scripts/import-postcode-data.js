/**
 * One-time import of backend/data/Total-Zones.db (SQLite) into the DB.
 * Replaces the old Total Zones.xlsx importer now that the source data has
 * grown to multiple countries (import-scale reasons: Excel's ~1M row/sheet
 * cap can't hold this anymore).
 *
 * Table "Total Zones - Suggestion List" -> PostcodeSuggestion (postcode
 * autocomplete for the address forms, and for the Home/Book pages'
 * destination-postcode field). Each row is a country code plus a combined
 * "<postcode>, <suburb>, <state>" string — some countries (SG, DE, ZA...)
 * only have "<postcode>, <suburb>" (no state). A "Hub" column (renamed
 * from "Region" in a later source-file revision — same data, just renamed
 * to match the Hub feature this now also resolves against) is also
 * present (currently only populated for India, e.g. "Srikakulam") — powers
 * the admin Pickup-orders panel's origin state/region filters. An "Airport"
 * column (populated for AU/NZ/CA/GB/US/IN) is also imported, one IATA-style
 * code per postcode — powers Order.airportCode (see
 * pricingEngine.resolveAirportForDestination), which drives the Manifest
 * tab's sub-region grouping. Deliberately per-postcode rather than
 * per-Zone: a single pricing Zone like "Australia 2" can span several real
 * airports depending on suburb.
 *
 * Table "Total Zones - Zones" -> PostcodeZone (Country, Postcode, Zone
 * name, e.g. "India 1", "Australia 2"). India's postcodes all map to a
 * single zone name in this file, so — to avoid orphaning the existing
 * production RateCard rows that already point at the real "India-urban"
 * origin zone — every IN row is mapped onto that pre-existing zone rather
 * than a newly created one. AU/NZ zones (Australia 1-4, New Zealand 1-3)
 * are brand new, so those get created fresh; nothing references them yet,
 * so this import alone doesn't change any live pricing — that only happens
 * once rate cards are added for these zones and the destination pricing
 * logic is updated to resolve zones by postcode instead of just by country.
 *
 * Usage: node scripts/import-postcode-data.js
 */
const path = require('path');
const Database = require('better-sqlite3');
const { prisma } = require('../src/config/db');

function slugCode(name) {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
}

// Germany/Malaysia/Singapore postcodes are always a fixed digit count
// (5/5/6) by national postal standard — but the source file lost leading
// zeros on some rows (almost certainly an Excel numeric-column export at
// some point upstream), leaving e.g. Berlin's "10875" fine but Bonn's
// "04160" stored as "4160". Zero-pad back to the correct fixed width so
// these still exact-match whatever the customer actually types/picks from
// suggestions — South Africa is already consistently 4 digits, included
// here only so a future short row for it gets caught the same way.
const FIXED_POSTCODE_LENGTH = { DE: 5, MY: 5, SG: 6, ZA: 4 };
function normalizePostcode(countryCode, postcode) {
  const len = FIXED_POSTCODE_LENGTH[countryCode];
  if (!len || !postcode) return postcode;
  return postcode.padStart(len, '0');
}

// The source file uses "TS" for Telangana (the old vehicle-registration-
// style code) — the app's own IN_STATES map (frontend/src/utils/
// regionNames.js) already expects "TG" (the ISO 3166-2:IN code) as
// Telangana's short form, so "TS" never gets expanded to "Telangana"
// anywhere it's displayed/saved. Remap at import time so this stays fixed
// across future re-imports of an updated source file.
const IN_STATE_CODE_FIXES = { TS: 'TG', DH: 'DN' };
function normalizeIndiaState(countryCode, state) {
  if (countryCode !== 'IN' || !state) return state;
  return IN_STATE_CODE_FIXES[state] || state;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The proxied Railway connection has hung mid-import before — not an
// error, just a promise that never resolves or rejects — over a run this
// long (~600 sequential round-trips for the Suggestions table). A plain
// try/catch retry can't recover from that (there's nothing to catch), so
// race each batch against a timeout too; on either a real error or a
// timeout, force a fresh connection via $disconnect() (Prisma reconnects
// lazily on the next query) and retry with backoff.
async function withRetry(fn, { attempts = 4, label = 'batch', timeoutMs = 30000 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs)),
      ]);
    } catch (err) {
      if (attempt === attempts) throw err;
      console.error(`\n${label} failed (attempt ${attempt}/${attempts}): ${err.message}. Reconnecting and retrying...`);
      await prisma.$disconnect();
      await sleep(attempt * 2000);
    }
  }
}

// Splits a combined "<postcode>, <suburb>[, <state>]" string. Some
// countries in this dataset have no state/province segment at all (SG, DE,
// ZA...), so only treat the last segment as `state` when there are 3+
// segments; anything in between is rejoined as the suburb, to survive the
// rare suburb name that itself contains a comma.
function parseCombinedPostcode(raw) {
  const parts = raw.split(',').map((p) => p.replace(/\s+/g, ' ').trim()).filter((p) => p.length);
  if (parts.length === 0) return null;
  const postcode = parts[0];
  if (parts.length === 1) return { postcode, suburb: null, state: null };
  if (parts.length === 2) return { postcode, suburb: parts[1], state: null };
  return { postcode, suburb: parts.slice(1, -1).join(', '), state: parts[parts.length - 1] };
}

async function importSuggestions(db) {
  // GB (the four former UK-constituent-part rows, merged) is by far the
  // largest single country here (~1.83M), bigger than Canada (~900K) which
  // used to hold that spot — importing it last means a disk-space (or any
  // other) failure partway through still leaves every smaller country's
  // data intact.
  const rows = db.prepare(`
    SELECT "Country Code" as countryCode, "Postcode" as combined, "Hub" as region, "Airport" as airport
    FROM "Total Zones - Suggestion List"
    ORDER BY CASE
      WHEN "Country Code" = 'GB' THEN 2
      WHEN "Country Code" = 'CA' THEN 1
      ELSE 0
    END, "Country Code"
  `).all();

  const parsed = [];
  for (const { countryCode, combined, region, airport } of rows) {
    if (!countryCode || !combined) continue;
    const p = parseCombinedPostcode(combined);
    if (!p || !p.postcode || !p.suburb) continue; // malformed row — skip rather than guess
    parsed.push({
      countryCode,
      postcode: normalizePostcode(countryCode, p.postcode),
      suburb: p.suburb,
      state: normalizeIndiaState(countryCode, p.state),
      region: region ? region.trim() : null,
      airport: airport ? airport.trim() : null,
    });
  }

  console.log(`Suggestions: parsed ${parsed.length} of ${rows.length} rows.`);

  await prisma.postcodeSuggestion.deleteMany({});
  const BATCH = 5000;
  for (let i = 0; i < parsed.length; i += BATCH) {
    const batch = parsed.slice(i, i + BATCH);
    await withRetry(() => prisma.postcodeSuggestion.createMany({ data: batch }), { label: `Suggestions batch at ${i}` });
    process.stdout.write(`\rSuggestions imported ${Math.min(i + BATCH, parsed.length)}/${parsed.length}`);
  }
  console.log('');
}

async function importZones(db) {
  const rows = db.prepare(`SELECT "Country" as countryCode, "Postcode" as postcode, "Zone" as zoneName FROM "Total Zones - Zones"`).all();
  for (const r of rows) r.postcode = normalizePostcode(r.countryCode, String(r.postcode || '').trim().toUpperCase());

  // India already has real rate cards pointing at the existing production
  // origin zone — reuse it instead of creating a new "India 1" zone, which
  // would silently break domestic pricing (no rate card would match it).
  const existingOriginZones = await prisma.zone.findMany({ where: { kind: 'origin' } });
  if (existingOriginZones.length !== 1) {
    throw new Error(
      `Expected exactly one existing origin zone to map India onto, found ${existingOriginZones.length}. ` +
      `Resolve manually before re-running this import.`
    );
  }
  const indiaZoneId = existingOriginZones[0].id;
  console.log(`India -> reusing existing origin zone "${existingOriginZones[0].name}" (${existingOriginZones[0].code})`);

  const zoneIdByKey = {}; // `${countryCode}:${zoneName}` -> zone id
  const otherRows = rows.filter((r) => r.countryCode !== 'IN');
  const otherZoneNames = [...new Set(otherRows.map((r) => r.zoneName))];
  for (const name of otherZoneNames) {
    const zone = await prisma.zone.upsert({
      where: { code: slugCode(name) },
      update: { name, kind: 'destination' },
      create: { code: slugCode(name), name, kind: 'destination' },
    });
    console.log(`Zone "${name}" -> ${zone.code} (${zone.id})`);
    for (const cc of new Set(otherRows.filter((r) => r.zoneName === name).map((r) => r.countryCode))) {
      zoneIdByKey[`${cc}:${name}`] = zone.id;
    }
  }

  // The source sheet has a handful of (country, postcode) keys entered more
  // than once — usually harmless exact duplicates, but sometimes the same
  // postcode was assigned to two different zones (a real conflict in the
  // source data, not something safe to resolve by guessing). Dedupe the
  // former; drop + report the latter rather than silently picking one.
  const zoneNamesByKey = new Map(); // `${countryCode}:${postcode}` -> Set<zoneName>
  for (const r of rows) {
    const key = `${r.countryCode}:${r.postcode.trim().toUpperCase()}`;
    if (!zoneNamesByKey.has(key)) zoneNamesByKey.set(key, new Set());
    zoneNamesByKey.get(key).add(r.zoneName);
  }
  const conflicts = [...zoneNamesByKey.entries()].filter(([, names]) => names.size > 1);
  if (conflicts.length) {
    console.log(`\nWARNING: ${conflicts.length} postcode(s) map to more than one zone in the source data — skipping these, resolve manually:`);
    for (const [key, names] of conflicts) console.log(`  ${key} -> ${[...names].join(' / ')}`);
    console.log('');
  }
  const conflictKeys = new Set(conflicts.map(([key]) => key));

  const seenKeys = new Set();
  const parsed = [];
  for (const r of rows) {
    const key = `${r.countryCode}:${r.postcode.trim().toUpperCase()}`;
    if (conflictKeys.has(key) || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const zoneId = r.countryCode === 'IN' ? indiaZoneId : zoneIdByKey[`${r.countryCode}:${r.zoneName}`];
    if (!zoneId) continue;
    parsed.push({ countryCode: r.countryCode, postcode: r.postcode, zoneId });
  }

  console.log(`Zones: parsed ${parsed.length} of ${rows.length} rows (${conflictKeys.size} conflicting keys skipped).`);

  await prisma.postcodeZone.deleteMany({});
  const BATCH = 5000;
  for (let i = 0; i < parsed.length; i += BATCH) {
    const batch = parsed.slice(i, i + BATCH);
    await withRetry(() => prisma.postcodeZone.createMany({ data: batch, skipDuplicates: true }), { label: `Zones batch at ${i}` });
    process.stdout.write(`\rZones imported ${Math.min(i + BATCH, parsed.length)}/${parsed.length}`);
  }
  console.log('');
}

async function main() {
  const filePath = path.join(__dirname, '../data/Total-Zones.db');
  const db = new Database(filePath, { readonly: true });

  await importZones(db);
  await importSuggestions(db);

  db.close();
}

module.exports = { importZones, importSuggestions };

if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
