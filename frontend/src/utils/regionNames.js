// Canada/US postcode-suggestion data (see Total Zones - Suggestion List)
// stores the province/state as a 2-letter code (e.g. "ON", "VA") — these
// maps expand that to the full name for display/storage, since customers
// and staff expect to see/print the full name, not the abbreviation.
export const CA_PROVINCES = {
  AB: 'Alberta',
  BC: 'British Columbia',
  MB: 'Manitoba',
  NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador',
  NS: 'Nova Scotia',
  NT: 'Northwest Territories',
  NU: 'Nunavut',
  ON: 'Ontario',
  PE: 'Prince Edward Island',
  QC: 'Quebec',
  SK: 'Saskatchewan',
  YT: 'Yukon',
};

export const US_STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

// India's own postcode-suggestion data uses the same informal 2-letter
// vehicle-registration-style codes (e.g. "TG", "AP") — the sender address
// is always India, so this only ever needs normalizing for display, never
// a dropdown (unlike CA/US below, whose fuller REGION_OPTIONS_BY_COUNTRY
// map also drives the State/Province field being a <select> at all).
export const IN_STATES = {
  AN: 'Andaman and Nicobar Islands', AP: 'Andhra Pradesh', AR: 'Arunachal Pradesh', AS: 'Assam',
  BR: 'Bihar', CH: 'Chandigarh', CG: 'Chhattisgarh', DN: 'Dadra and Nagar Haveli and Daman and Diu',
  DL: 'Delhi', GA: 'Goa', GJ: 'Gujarat', HR: 'Haryana', HP: 'Himachal Pradesh',
  JK: 'Jammu and Kashmir', JH: 'Jharkhand', KA: 'Karnataka', KL: 'Kerala', LA: 'Ladakh',
  LD: 'Lakshadweep', MP: 'Madhya Pradesh', MH: 'Maharashtra', MN: 'Manipur', ML: 'Meghalaya',
  MZ: 'Mizoram', NL: 'Nagaland', OD: 'Odisha', PY: 'Puducherry', PB: 'Punjab', RJ: 'Rajasthan',
  SK: 'Sikkim', TN: 'Tamil Nadu', TG: 'Telangana', TR: 'Tripura', UP: 'Uttar Pradesh',
  UK: 'Uttarakhand', WB: 'West Bengal',
};

// Same story for AU/NZ/MY's own postcode-suggestion data — standard
// state/region abbreviations, normalized for display only (see IN_STATES
// above for why these don't also become dropdowns).
const AU_STATES = {
  ACT: 'Australian Capital Territory', NSW: 'New South Wales', NT: 'Northern Territory',
  QLD: 'Queensland', SA: 'South Australia', TAS: 'Tasmania', VIC: 'Victoria', WA: 'Western Australia',
};

const NZ_REGIONS = {
  AUK: 'Auckland', BOP: 'Bay of Plenty', CAN: 'Canterbury', GIS: 'Gisborne', HKB: "Hawke's Bay",
  MBH: 'Marlborough', MWT: 'Manawatū-Whanganui', NSN: 'Nelson', NTL: 'Northland', OTA: 'Otago',
  STL: 'Southland', TAS: 'Tasman', TKI: 'Taranaki', WGN: 'Wellington', WKO: 'Waikato', WTC: 'West Coast',
};

const MY_STATES = {
  JHR: 'Johor', KDH: 'Kedah', KTN: 'Kelantan', KUL: 'Kuala Lumpur', LBN: 'Labuan',
  MLK: 'Melaka', NSN: 'Negeri Sembilan', PHG: 'Pahang', PJY: 'Putrajaya', PLS: 'Perlis',
  PNG: 'Pulau Pinang', PRK: 'Perak', SBH: 'Sabah', SGR: 'Selangor', SRW: 'Sarawak', TRG: 'Terengganu',
};

const REGION_OPTIONS_BY_COUNTRY = { CA: CA_PROVINCES, US: US_STATES };
// Superset used only for value normalization (display/storage) — every
// country whose postcode-suggestion data carries an abbreviated state/
// region, whether or not it also gets a dropdown (see getRegionFieldConfig
// below — only CA/US do).
const REGION_ABBREVIATIONS_BY_COUNTRY = { ...REGION_OPTIONS_BY_COUNTRY, IN: IN_STATES, AU: AU_STATES, NZ: NZ_REGIONS, MY: MY_STATES };

// Expands a stored 2-letter code to its full name for the given country —
// a no-op for any value that isn't a recognized code (already a full name,
// or a country with no such map), so this is safe to call unconditionally.
export function normalizeRegionValue(countryCode, value) {
  const options = REGION_ABBREVIATIONS_BY_COUNTRY[countryCode];
  if (!options || !value) return value;
  return options[value.trim().toUpperCase()] || value;
}

// Reverse of IN_STATES — for PRINTED/DISPLAYED text only (address
// summaries, tables, chips). Never used for storage, filtering, form
// values, or comparison — Address.state itself stays a full name; this
// only shortens it at render time, right where it's shown. Pass-through
// for anything not a recognized full India state name (already a code,
// another country's own state/region, free text), so it's safe to apply
// unconditionally to any state value that reaches the screen.
const IN_STATE_CODES_BY_NAME = Object.fromEntries(Object.entries(IN_STATES).map(([code, name]) => [name, code]));
export function abbreviateInState(value) {
  return (value && IN_STATE_CODES_BY_NAME[value]) || value;
}

// Per-country config for the receiver/sender address form's "State" field —
// hidden entirely for countries with no meaningful equivalent, a dropdown
// of full names for CA/US, a plain free-text field for GB labeled "County"
// (no source data to auto-fill it from, so staff/customers type it in),
// and the same plain free-text field (the original behavior) for anything
// else.
export function getRegionFieldConfig(countryCode) {
  if (countryCode === 'DE' || countryCode === 'SG') return { hidden: true };
  // alwaysEditable: postcode suggestions never carry a county/suburb for
  // GB/ZA, so there's nothing to have auto-filled this from — it must stay
  // editable even where the receiver's other fields (postcode/city) are
  // locked to whatever was quoted.
  if (countryCode === 'GB') return { label: 'County', alwaysEditable: true };
  if (countryCode === 'ZA') return { label: 'Suburb', alwaysEditable: true };
  // Ireland's postcode-suggestion data (Eircode routing keys) does carry a
  // county per row, unlike GB/ZA above — so this stays locked-to-quote like
  // the default case, just relabeled.
  if (countryCode === 'IE') return { label: 'County' };
  // Netherlands' postcode-suggestion data (GeoNames) carries a province per
  // row too — same locked-to-quote behavior as IE/India, just relabeled.
  if (countryCode === 'NL') return { label: 'Province' };
  // Sweden's postcode-suggestion data (GeoNames) carries a county per row —
  // same locked-to-quote behavior, just relabeled.
  if (countryCode === 'SE') return { label: 'County' };
  // UAE has no state/province breakdown data at all — its Emirate already
  // lives in the postcode slot (see AE's 7 PostcodeSuggestion rows).
  if (countryCode === 'AE') return { hidden: true };
  // Saudi Arabia/Kuwait have no real per-district postal code data
  // available (unofficial sources disagreed on numeric codes for the same
  // city), so — like AE — their PostcodeSuggestion rows use the city/area
  // name itself as the postcode. Region/governorate still carries real
  // info here though, unlike AE, so it stays a locked-to-quote field.
  if (countryCode === 'SA') return { label: 'Region' };
  if (countryCode === 'KW') return { label: 'Governorate' };
  // France/Spain/Italy's postcode-suggestion data (GeoNames) carries each
  // row's admin_name1 — officially "Région"/"Comunidad Autónoma"/"Regione"
  // in each language, all best translated as "Region" — same locked-to-
  // quote behavior as IE/NL/SE.
  if (countryCode === 'FR' || countryCode === 'ES' || countryCode === 'IT') return { label: 'Region' };
  // Portugal's admin_name1 is officially "Distrito" (District).
  if (countryCode === 'PT') return { label: 'District' };
  // Switzerland's postcode-suggestion data (GeoNames) carries a canton per
  // row — same locked-to-quote behavior as IE/NL/SE.
  if (countryCode === 'CH') return { label: 'Canton' };
  // Poland's admin_name1 is officially "Województwo" (Voivodeship).
  if (countryCode === 'PL') return { label: 'Voivodeship' };
  if (REGION_OPTIONS_BY_COUNTRY[countryCode]) {
    return { label: countryCode === 'CA' ? 'Province/Territory' : 'State', options: REGION_OPTIONS_BY_COUNTRY[countryCode] };
  }
  return { label: 'State' };
}
