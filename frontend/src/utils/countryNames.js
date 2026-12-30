// Covers the only countries the app ever books: India (fixed origin) plus
// the destination countries returned by GET /api/quote/countries.
export const COUNTRY_NAMES = {
  IN: 'India',
  AU: 'Australia',
  NZ: 'New Zealand',
  CA: 'Canada',
  GB: 'United Kingdom',
  US: 'United States',
  DE: 'Germany',
  MY: 'Malaysia',
  SG: 'Singapore',
  ZA: 'South Africa',
  IE: 'Ireland',
  NL: 'Netherlands',
  SE: 'Sweden',
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
  KW: 'Kuwait',
  FR: 'France',
  PT: 'Portugal',
  ES: 'Spain',
  IT: 'Italy',
  CH: 'Switzerland',
  AT: 'Austria',
  PL: 'Poland',
};

export function getCountryName(code) {
  return COUNTRY_NAMES[code] || code;
}
