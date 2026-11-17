// Business directories you can search for organisations (Settings → Automation → Organisation searches).
// The server side (what is searched and how) is supabase/functions/finder/directories.ts; ids must match.
export const DIRECTORIES = [
  { id: 'yelp_us', name: 'Yelp (US)', country: 'United States', gl: 'us' },
  { id: 'yellowpages_us', name: 'Yellow Pages (US)', country: 'United States', gl: 'us' },
  { id: 'bbb', name: 'BBB — Better Business Bureau', country: 'United States', gl: 'us' },
  { id: 'yellowpages_ca', name: 'YellowPages.ca', country: 'Canada', gl: 'ca' },
  { id: 'canada411', name: 'Canada411', country: 'Canada', gl: 'ca' },
  { id: '411ca', name: '411.ca', country: 'Canada', gl: 'ca' },
  { id: 'yelp_ca', name: 'Yelp (Canada)', country: 'Canada', gl: 'ca' },
  { id: 'gelbeseiten', name: 'Gelbe Seiten', country: 'Germany', gl: 'de' },
  { id: 'dasoertliche', name: 'Das Örtliche', country: 'Germany', gl: 'de' },
  { id: 'wlw', name: 'wlw.de — Wer liefert was (B2B suppliers)', country: 'Germany', gl: 'de' },
  { id: 'yell', name: 'Yell', country: 'United Kingdom', gl: 'uk' },
  { id: 'thomsonlocal', name: 'Thomson Local', country: 'United Kingdom', gl: 'uk' },
  { id: 'freeindex', name: 'FreeIndex', country: 'United Kingdom', gl: 'uk' },
  { id: 'scoot', name: 'Scoot', country: 'United Kingdom', gl: 'uk' },
  { id: 'yelp_uk', name: 'Yelp (UK)', country: 'United Kingdom', gl: 'uk' },
  { id: 'truelocal', name: 'True Local', country: 'Australia', gl: 'au' },
  { id: 'yellowpages_au', name: 'Yellow Pages (Australia)', country: 'Australia', gl: 'au' },
  { id: 'dlook', name: 'dLook', country: 'Australia', gl: 'au' },
  { id: 'yelp_au', name: 'Yelp (Australia)', country: 'Australia', gl: 'au' },
  { id: 'yellowpages_uae', name: 'Yellow Pages UAE', country: 'United Arab Emirates', gl: 'ae' },
  { id: 'emiratesbd', name: 'Emirates Business Directory (EmiratesBD)', country: 'United Arab Emirates', gl: 'ae' },
];

export const DIRECTORY_COUNTRIES = [...new Set(DIRECTORIES.map((d) => d.country))];
export const directoryName = (id) => DIRECTORIES.find((d) => d.id === id)?.name ?? 'Business directory';

// countries for map searches (Google country codes)
export const COUNTRIES = [
  { gl: 'in', name: 'India' }, { gl: 'us', name: 'United States' }, { gl: 'ca', name: 'Canada' }, { gl: 'uk', name: 'United Kingdom' },
  { gl: 'de', name: 'Germany' }, { gl: 'au', name: 'Australia' }, { gl: 'ae', name: 'United Arab Emirates' }, { gl: 'sa', name: 'Saudi Arabia' },
  { gl: 'sg', name: 'Singapore' }, { gl: 'nz', name: 'New Zealand' }, { gl: 'ie', name: 'Ireland' }, { gl: 'za', name: 'South Africa' },
];
