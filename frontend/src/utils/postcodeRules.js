// Expected postcode format per country — covers the same countries as
// countryNames.js. India/Australia/New Zealand/US/Germany/Malaysia/
// Singapore/South Africa postcodes are pure digits, so those are capped and
// stripped of non-digit input as the customer types. Canada and the UK mix
// letters and numbers (e.g. "K1A 0B1", "SW1A 1AA"), so those are just
// length-capped, not digit-restricted.
export const POSTCODE_RULES = {
  IN: { maxLength: 6, digitsOnly: true, hint: 'India postcodes are 6 digits' },
  AU: { maxLength: 4, digitsOnly: true, hint: 'Australia postcodes are 4 digits' },
  NZ: { maxLength: 4, digitsOnly: true, hint: 'New Zealand postcodes are 4 digits' },
  US: { maxLength: 5, digitsOnly: true, hint: 'US ZIP codes are 5 digits' },
  CA: { maxLength: 7, digitsOnly: false, hint: 'Canada postal codes look like K1A 0B1' },
  GB: { maxLength: 8, digitsOnly: false, hint: 'UK postcodes look like SW1A 1AA' },
  DE: { maxLength: 5, digitsOnly: true, hint: 'Germany postcodes are 5 digits' },
  MY: { maxLength: 5, digitsOnly: true, hint: 'Malaysia postcodes are 5 digits' },
  SG: { maxLength: 6, digitsOnly: true, hint: 'Singapore postcodes are 6 digits' },
  ZA: { maxLength: 4, digitsOnly: true, hint: 'South Africa postcodes are 4 digits' },
  // The customer types their full 7-character Eircode here (e.g.
  // "D02 AF30") — maxLength 8 allows for the space. Suggestions only query
  // once all 7 characters are in (see isReadyForSuggestions below), matched
  // against the first-3-character routing key against our suggestion data
  // (see quote.controller.js's IE branch) — the remaining 4 characters
  // identify one specific building, which no suggestion list could ever
  // enumerate, so they're taken as-is rather than matched against anything.
  IE: { maxLength: 8, digitsOnly: false, suggestMinLength: 7, hint: 'Enter your full Eircode, e.g. D02 AF30' },
  NL: { maxLength: 4, digitsOnly: true, hint: 'Netherlands postcodes are 4 digits' },
  SE: { maxLength: 5, digitsOnly: true, hint: 'Sweden postcodes are 5 digits' },
  // UAE has no real postal code system at all — this field is repurposed as
  // a neighborhood/area picker instead (406 real communities across all 7
  // Emirates — see ae-areas.json's provenance notes), so it must accept
  // letters, not just digits.
  AE: { maxLength: 20, digitsOnly: false, hint: 'Select your destination area' },
  // Saudi Arabia: real postal codes exist but no usable public dataset
  // does, so this is a city/district picker instead (searchable by either —
  // see quote.controller.js's postcodeSuggestions OR-match). Kuwait does
  // have a real postal code, compiled from secondary sources into the
  // (otherwise-unused) `region` column — still a name-based picker here
  // since that's what the sender actually knows to type.
  SA: { maxLength: 40, digitsOnly: false, hint: 'Select your destination city or district' },
  KW: { maxLength: 40, digitsOnly: false, hint: 'Select your destination area' },
  FR: { maxLength: 5, digitsOnly: true, hint: 'France postcodes are 5 digits' },
  ES: { maxLength: 5, digitsOnly: true, hint: 'Spain postcodes are 5 digits' },
  IT: { maxLength: 5, digitsOnly: true, hint: 'Italy postcodes are 5 digits' },
  // Portugal's "NNNN-NNN" format is granular down to street level
  // (~207k rows) — only worth querying suggestions once the 4-digit
  // district prefix (before the hyphen) is fully typed.
  PT: { maxLength: 8, digitsOnly: false, suggestMinLength: 4, hint: 'Portugal postcodes look like 1000-001' },
  CH: { maxLength: 4, digitsOnly: true, hint: 'Switzerland postcodes are 4 digits' },
  AT: { maxLength: 4, digitsOnly: true, hint: 'Austria postcodes are 4 digits' },
  // Poland's "NN-NNN" format, same reasoning as Portugal above — only worth
  // querying suggestions once the 2-digit district prefix (plus its
  // hyphen, since the backend's generic suggestion lookup won't query
  // anything under 3 characters) is typed.
  PL: { maxLength: 6, digitsOnly: false, suggestMinLength: 3, hint: 'Poland postcodes look like 00-001' },
};

export function getPostcodeRule(countryCode) {
  return POSTCODE_RULES[countryCode] || POSTCODE_RULES.IN;
}

// Digit-only countries' postcodes are a fixed length, not just capped at
// one — "India postcodes are 6 digits" means exactly 6, so a 5-digit entry
// is as invalid as an empty one. Non-digit formats (CA/GB's mixed
// letter+number codes, IE's Eircode, AE/SA/KW's picker fields) have no
// single fixed length here, so they're never flagged incomplete by this.
export function getPostcodeMinLength(countryCode) {
  const rule = getPostcodeRule(countryCode);
  return rule.digitsOnly ? rule.maxLength : undefined;
}
export function isPostcodeIncomplete(raw, countryCode) {
  const minLength = getPostcodeMinLength(countryCode);
  return minLength !== undefined && (raw || '').length < minLength;
}

// How many characters must be typed before querying for suggestions at
// all. A digit-only postcode (AU, NZ, US, etc.) is a fixed-length code
// shared by multiple suburbs, so a partial prefix just returns a long,
// unhelpful list — only worth querying once the full code is typed, hence
// defaulting to the country's own maxLength. Non-digit formats (CA/GB,
// which store one unique postcode per address rather than per area, and
// AE/SA/KW's free-text picker fields) fall back to a flat 3-character
// narrowing point instead, unless overridden per-country above (see IE,
// which needs the count to ignore a formatting space, and PT, which is
// only worth querying once its 4-digit district prefix is typed).
function getSuggestMinLength(countryCode) {
  const rule = getPostcodeRule(countryCode);
  return rule.suggestMinLength || (rule.digitsOnly ? rule.maxLength : 3);
}
export function isReadyForSuggestions(raw, countryCode) {
  return raw.replace(/\s+/g, '').length >= getSuggestMinLength(countryCode);
}

// Label for the destination field itself — most countries call it a
// postcode, but AE/SA/KW have no usable numeric postcode data, so their
// suggestion lists are keyed by place name instead (area/city/area).
const DESTINATION_FIELD_LABEL = { AE: 'Destination area', SA: 'Destination city', KW: 'Destination area', IE: 'Destination Eircode' };
export function getDestinationFieldLabel(countryCode) {
  return DESTINATION_FIELD_LABEL[countryCode] || 'Destination postcode';
}

// Sanitizes a raw postcode input against a country's rule — strips
// non-digits for digit-only countries, and caps length for all of them.
export function sanitizePostcode(v, countryCode) {
  const rule = getPostcodeRule(countryCode);
  const cleaned = rule.digitsOnly ? v.replace(/\D/g, '') : v;
  return cleaned.slice(0, rule.maxLength);
}
