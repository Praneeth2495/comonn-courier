const { generateQuote } = require('../services/pricingEngine');
const { sendEmail } = require('../services/emailService');
const { prisma } = require('../config/db');

// Service has no natural sort column, so order explicitly (Express first,
// then Economy, then anything else) whenever showing a comparison list.
const SERVICE_ORDER = ['EXPRESS', 'ECONOMY'];

/** Quotes every active service for the same destination/items/origin, skipping any with no rate card rather than failing the whole comparison. */
async function quoteAllServices({ destinationCountryCode, destinationPostcode, items, declaredValue, originPostcode }) {
  const services = await prisma.service.findMany({ where: { isActive: true }, select: { code: true } });
  services.sort((a, b) => {
    const ai = SERVICE_ORDER.indexOf(a.code);
    const bi = SERVICE_ORDER.indexOf(b.code);
    return (ai === -1 ? SERVICE_ORDER.length : ai) - (bi === -1 ? SERVICE_ORDER.length : bi);
  });

  const quotes = [];
  for (const s of services) {
    try {
      const quote = await generateQuote({
        serviceCode: s.code,
        destinationCountryCode,
        destinationPostcode,
        items,
        declaredValue,
        originCountryCode: originPostcode ? 'IN' : undefined,
        originPostcode,
      });
      quotes.push(quote);
    } catch (innerErr) {
      if (innerErr.code === 'RATE_CARD_NOT_FOUND') continue;
      throw innerErr;
    }
  }
  return quotes;
}

// Mirrors the Book page's Instant Booking box + "Choose a service" list
// (all available services, not just one) so the email reads like a
// snapshot of what the customer saw on screen.
function renderQuoteEmailHtml(quotes, { originText, resumeUrl }) {
  const first = quotes[0];
  const itemRows = first.items
    .map(
      (it) =>
        `<tr><td style="padding:6px 10px;border-bottom:1px solid #EDEAE2;font-size:13px;">${it.itemType} x${it.quantity}</td><td style="padding:6px 10px;border-bottom:1px solid #EDEAE2;font-size:13px;">${it.lengthCm && it.widthCm && it.heightCm ? `${it.lengthCm}×${it.widthCm}×${it.heightCm} cm` : '—'}</td><td style="padding:6px 10px;border-bottom:1px solid #EDEAE2;font-size:13px;">${it.actualWeightKg} kg each</td></tr>`
    )
    .join('');

  const serviceRows = quotes
    .map(
      (q) => `
        <table style="width:100%;border-collapse:collapse;border:1px solid #E7E3DA;border-radius:10px;margin-bottom:10px;">
          <tr>
            <td style="padding:14px 16px;">
              <div style="font-weight:700;font-size:14px;color:#171C2C;">${q.service.name}</div>
              <div style="font-size:12px;color:#8A93A6;margin-top:2px;">${q.service.transitDays} business days · ${q.zone.name}</div>
            </td>
            <td style="padding:14px 16px;text-align:right;white-space:nowrap;">
              <div style="font-size:20px;font-weight:700;color:#0E1B3D;">₹${q.pricing.grandTotal.toFixed(2)}</div>
              <div style="font-size:11px;color:#8A93A6;margin-top:2px;">${q.weight.chargeableWeightKg} kg billed</div>
            </td>
          </tr>
        </table>`
    )
    .join('');

  return `
    <div style="font-family:sans-serif;max-width:520px;margin:0 auto;color:#171C2C;background:#F7F5F0;padding:22px;">
      <div style="background:#fff;border-radius:14px;padding:22px;border:1px solid #E7E3DA;">
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
          <tr>
            <td style="font-size:17px;font-weight:700;color:#171C2C;">Instant Booking</td>
            <td style="text-align:right;">
              <span style="background:#EAF0FF;color:#2451FF;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;">Get a quote in 4 clicks</span>
            </td>
          </tr>
        </table>
        <table style="width:100%;border-collapse:collapse;margin-bottom:14px;">
          <tr>
            <td style="width:50%;vertical-align:top;padding-right:10px;">
              <div style="font-size:11px;color:#8A93A6;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px;">Origin</div>
              <div style="font-size:14px;font-weight:600;">${originText || 'India'}</div>
            </td>
            <td style="width:50%;vertical-align:top;">
              <div style="font-size:11px;color:#8A93A6;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px;">Destination</div>
              <div style="font-size:14px;font-weight:600;">${first.zone.name}</div>
            </td>
          </tr>
        </table>
        <table style="width:100%;border-collapse:collapse;border-top:1px dashed #E7E3DA;padding-top:10px;">
          <thead><tr style="text-align:left;color:#8A93A6;font-size:11px;text-transform:uppercase;">
            <th style="padding:8px 10px 6px;">Item</th><th style="padding:8px 10px 6px;">Dimensions</th><th style="padding:8px 10px 6px;">Weight</th>
          </tr></thead>
          <tbody>${itemRows}</tbody>
        </table>
      </div>

      <div style="background:#fff;border-radius:14px;padding:20px 22px;margin-top:16px;border:1px solid #E7E3DA;">
        <h3 style="margin:0 0 14px;font-size:15px;color:#171C2C;">Choose a service</h3>
        ${serviceRows}
      </div>

      ${resumeUrl ? `<a href="${resumeUrl}" style="display:block;text-align:center;margin-top:18px;background:#FF5A36;color:#fff;text-decoration:none;font-weight:700;padding:14px;border-radius:10px;font-size:15px;">Continue booking →</a>` : ''}

      <p style="font-size:12px;color:#8A93A6;text-align:center;margin-top:16px;">This quote is valid for a limited time and may vary based on final parcel weight/dimensions at pickup.</p>
    </div>
  `;
}

/**
 * POST /api/quote
 * Public instant-quote endpoint. Does not require login or create an order.
 * Body: {
 *   serviceCode, destinationCountryCode,
 *   items: [{ itemType, actualWeightKg, lengthCm, widthCm, heightCm, quantity }],
 *   declaredValue
 * }
 */
async function getInstantQuote(req, res, next) {
  try {
    const { serviceCode, destinationCountryCode, destinationPostcode, items, declaredValue, originPostcode, originState } = req.body;

    if (!destinationCountryCode || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        error: 'destinationCountryCode and at least one item are required',
      });
    }
    // Dimensions are optional — if omitted, pricing falls back to actual
    // weight (chargeable weight = max(actual, volumetric), volumetric = 0).
    for (const [i, item] of items.entries()) {
      if (!item.actualWeightKg) return res.status(400).json({ error: `items[${i}].actualWeightKg is required` });
    }

    // If no service specified, quote every active service so the frontend
    // can render a comparison list.
    let quotes;
    if (serviceCode) {
      quotes = [
        await generateQuote({
          serviceCode,
          destinationCountryCode,
          destinationPostcode,
          items,
          declaredValue,
          originCountryCode: originPostcode ? 'IN' : undefined,
          originPostcode,
        }),
      ];
    } else {
      quotes = await quoteAllServices({ destinationCountryCode, destinationPostcode, items, declaredValue, originPostcode });
    }

    if (quotes.length === 0) {
      return res.status(422).json({ error: 'No service available for this destination/weight' });
    }

    // Quotes still compute and return normally even for a not-yet-serviced
    // origin state — the frontend shows the real numbers dimmed under a
    // "Coming Soon" banner rather than hiding them outright, but uses this
    // flag to block actually proceeding to book. No row for the state at
    // all means active (opt-out, not opt-in) — see ServiceableState in
    // schema.prisma.
    let originServiceable = true;
    if (originState) {
      const row = await prisma.serviceableState.findUnique({ where: { state: originState } });
      if (row && !row.isActive) originServiceable = false;
    }

    res.json({ quotes, originServiceable });
  } catch (err) {
    next(err);
  }
}

// Destination dropdown is limited to the countries actually covered by the
// Total Zones - Zones source file (postcode-level pricing data) — IN is in
// that file too, but only as an origin/pickup country, not a destination.
// DE/MY/SG/ZA have postcode-zone data imported (see
// scripts/import-destination-zones.js) but — unlike AU/NZ/CA/GB/US — no
// RateCard rows yet for their zones (DE1/DE2-Ferry, MY1/MY2/East Malaysia,
// SIN1, ZA1-Metro/ZA2-Urban): a customer can select them and enter a
// postcode, but the quote itself will fail until rate cards are added for
// those zones via the Pricing admin panel.
const DESTINATION_COUNTRY_CODES = ['AU', 'NZ', 'CA', 'GB', 'US', 'DE', 'MY', 'SG', 'ZA', 'IE', 'NL', 'SE', 'AE', 'SA', 'KW', 'FR', 'PT', 'ES', 'IT', 'CH', 'AT', 'PL'];

// This list is identical for every visitor and only changes when an admin
// edits zone/country mappings in the Pricing panel — a rare, deliberate
// action — yet every page load (home, quote, payment) fetches it fresh,
// and it's one of the slowest first-party calls on the site (DB round-trip
// latency dominates since the query itself is tiny). A short TTL cache
// turns that into a few-ms in-process read for almost every request
// without risking meaningfully stale data.
let countriesCache = null; // { expiresAt, data }
const COUNTRIES_CACHE_TTL_MS = 5 * 60 * 1000;

/** GET /api/quote/countries — for the destination dropdown, grouped by zone */
async function listCountries(req, res, next) {
  try {
    if (countriesCache && countriesCache.expiresAt > Date.now()) {
      return res.json({ countries: countriesCache.data });
    }
    const countries = await prisma.countryZone.findMany({
      where: { countryCode: { in: DESTINATION_COUNTRY_CODES } },
      include: { zone: { select: { code: true, name: true } } },
      orderBy: { countryName: 'asc' },
    });
    countriesCache = { data: countries, expiresAt: Date.now() + COUNTRIES_CACHE_TTL_MS };
    res.json({ countries });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/quote/addon-pricing — public, for the Payment page's flat
 * add-on cards (Cardboard/Packing/Wrapping) to show the live, admin-set
 * price instead of a hardcoded number.
 */
async function listAddonPricing(req, res, next) {
  try {
    const rows = await prisma.addonPricing.findMany({ orderBy: { code: 'asc' } });
    res.json({ addons: rows.map((r) => ({ code: r.code, label: r.label, unitPrice: Number(r.unitPrice), perBox: r.perBox })) });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/quote/warranty-tiers — public, for the Payment page's transit
 * warranty dropdown to show the live, admin-set coverage/price brackets
 * instead of a hardcoded list.
 */
async function listWarrantyTiers(req, res, next) {
  try {
    const rows = await prisma.warrantyTier.findMany({ orderBy: { coverage: 'asc' } });
    res.json({ tiers: rows.map((r) => ({ coverage: r.coverage, price: Number(r.price) })) });
  } catch (err) {
    next(err);
  }
}

/** GET /api/quote/services */
async function listServices(req, res, next) {
  try {
    const services = await prisma.service.findMany({ where: { isActive: true } });
    res.json({ services });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/quote/postcode-suggestions?postcode=532001&countryCode=IN
 * countryCode defaults to IN (origin — pickup is always domestic). India
 * postcodes are a fixed 6 digits and looked up by exact match, since one
 * PIN can map to several suburbs (different post offices sharing the same
 * code) — every match is returned for the customer to pick from. Other
 * countries (used for the destination field) don't have a fixed postcode
 * length here yet, so any partial entry of 3+ characters is matched as a
 * prefix; this returns [] for any country whose postcode data hasn't been
 * imported yet (currently everything except India).
 */
async function postcodeSuggestions(req, res, next) {
  try {
    const countryCode = (req.query.countryCode || 'IN').toUpperCase();
    const postcode = (req.query.postcode || '').trim();

    if (countryCode === 'IN') {
      if (postcode.length !== 6 || !/^\d{6}$/.test(postcode)) {
        return res.json({ suggestions: [] });
      }
      const suggestions = await prisma.postcodeSuggestion.findMany({
        where: { countryCode: 'IN', postcode },
        select: { postcode: true, suburb: true, state: true },
        orderBy: { suburb: 'asc' },
      });
      return res.json({ suggestions });
    }

    // Ireland: the customer types their full 7-character Eircode (e.g.
    // "D02 AF30"), not a prefix of a stored value — only the first 3
    // characters (the routing key) are matchable against our suggestion
    // data at all, so look those up by exact match instead of startsWith.
    if (countryCode === 'IE') {
      const routingKey = postcode.replace(/\s+/g, '').toUpperCase().slice(0, 3);
      if (routingKey.length < 3) return res.json({ suggestions: [] });
      const suggestions = await prisma.postcodeSuggestion.findMany({
        where: { countryCode: 'IE', postcode: routingKey },
        select: { postcode: true, suburb: true, state: true },
        orderBy: { suburb: 'asc' },
      });
      return res.json({ suggestions });
    }

    if (postcode.length < 3) return res.json({ suggestions: [] });

    // Once the customer has typed a complete postcode for one of these
    // fixed-length countries, match it exactly instead of as a capped
    // prefix — one code can legitimately span dozens of suburbs (e.g. AU
    // 6330 covers 50 real suburbs around Albany), and the old `take: 20`
    // silently dropped anything past the first 20 with no indication more
    // existed. Left out of this map: GB/CA (and PT's "NNNN-NNN") store a
    // full per-address postcode, not one shared across an area — those are
    // meant to be typed progressively, so a short prefix there can
    // legitimately match thousands of rows and still needs the cap below.
    const FIXED_LENGTH_COUNTRIES = { AU: 4, NZ: 4, ZA: 4, NL: 4, CH: 4, AT: 4, DE: 5, IT: 5, SE: 5, MY: 5, US: 5, FR: 5, ES: 5, SG: 6 };
    const fixedLen = FIXED_LENGTH_COUNTRIES[countryCode];
    if (fixedLen && postcode.length === fixedLen) {
      const suggestions = await prisma.postcodeSuggestion.findMany({
        where: { countryCode, postcode: postcode.toUpperCase() },
        select: { postcode: true, suburb: true, state: true },
        orderBy: { suburb: 'asc' },
      });
      return res.json({ suggestions });
    }

    // mode: 'insensitive' matters here specifically — GB/CA's data happens
    // to be stored all-uppercase (matching the .toUpperCase() above by
    // convention), but AE/SA/KW's picker data is Title Case ("Jumeirah",
    // "Riyadh Region"), which Postgres's default case-sensitive startsWith
    // would never match against an upper-cased search term. Without this,
    // every AE/SA/KW search silently returned zero results regardless of
    // how much suggestion data existed.
    //
    // Matches on EITHER postcode or suburb, not postcode alone — Saudi
    // Arabia's `postcode` here is the district name, `suburb` the city
    // (e.g. postcode="Al Olaya", suburb="Riyadh"); a customer typing the
    // city they actually know ("Riy...") would otherwise get zero matches
    // since no district happens to start with it. Purely additive for
    // every other country too (e.g. lets GB be searched by town name).
    const suggestions = await prisma.postcodeSuggestion.findMany({
      where: {
        countryCode,
        OR: [
          { postcode: { startsWith: postcode, mode: 'insensitive' } },
          { suburb: { startsWith: postcode, mode: 'insensitive' } },
        ],
      },
      select: { postcode: true, suburb: true, state: true },
      orderBy: [{ postcode: 'asc' }, { suburb: 'asc' }],
      take: 20,
    });
    res.json({ suggestions });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/quote/email
 * Re-prices server-side (never trust a client-cached quote for the emailed
 * numbers) and sends the quote to the given address via Resend.
 */
async function emailQuote(req, res, next) {
  try {
    const { email, destinationCountryCode, destinationPostcode, destinationSuburb, destinationState, items, declaredValue, originPostcode, originSuburb, originState } = req.body;

    if (!email || !destinationCountryCode || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'email, destinationCountryCode and items are required' });
    }

    const quotes = await quoteAllServices({ destinationCountryCode, destinationPostcode, items, declaredValue, originPostcode });
    if (quotes.length === 0) {
      return res.status(422).json({ error: 'No service available for this destination/weight' });
    }

    const originText = originPostcode ? [originPostcode, originSuburb, originState].filter(Boolean).join(', ') : undefined;

    // "Continue booking" resumes the Book page with everything pre-filled
    // and auto-fetches services immediately, same as the Home page handoff.
    // quotedPrices snapshots what was actually emailed (per service code) —
    // air freight rates move day to day, so a customer clicking this link
    // later may land on different, re-fetched totals; the Quote page
    // compares against this snapshot to explain the difference instead of
    // silently showing a number that doesn't match the email.
    const resumePayload = {
      destinationCountryCode,
      destinationPostcode,
      destinationSuburb,
      destinationState,
      items,
      originPostcode,
      originSuburb,
      originState,
      autoFetch: true,
      quotedPrices: Object.fromEntries(quotes.map((q) => [q.service.code, q.pricing.grandTotal])),
    };
    const base = (process.env.CLIENT_ORIGIN || 'https://www.comonn.in').split(',')[0].trim();
    const resumeUrl = `${base}/quote?resume=${Buffer.from(JSON.stringify(resumePayload)).toString('base64url')}`;

    await sendEmail({
      to: email,
      subject: `Your Comonn quote — to ${quotes[0].zone.name}`,
      html: renderQuoteEmailHtml(quotes, { originText, resumeUrl }),
    });

    // Marketing-outreach signal for the admin Orders > Unconfirmed > Leads
    // tab — logged after the send succeeds, not before, so a failed email
    // (bad address, provider outage) never counts as a lead. Never blocks
    // or fails the customer-facing response if this write has an issue.
    prisma.quoteEmailLead.create({ data: { email, destinationCountryCode } }).catch(() => {});

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { getInstantQuote, listCountries, listServices, listAddonPricing, listWarrantyTiers, postcodeSuggestions, emailQuote, quoteAllServices };
