// ─────────────────────────────────────────────────────────────
// Get started: turn "what you sell" + "where you sell" into Find clients searches.
//
//   Offering "Education by XR"  →  who buys it: "Schools, colleges"
//   Cities: "Jaipur, Delhi"
//   → searches: Schools · Jaipur, Schools · Delhi, Colleges · Jaipur, Colleges · Delhi
//
// Searches use OpenStreetMap (free, no key). The words below must stay in step with
// OSM_KINDS in supabase/functions/finder/prospects.ts (the server decides what to look for).
// ─────────────────────────────────────────────────────────────

// Ready ideas per offering category, used when an offering has no "who buys it" yet
export const CUSTOMER_IDEAS = {
  education: ['CBSE schools', 'international schools', 'ICSE schools', 'engineering colleges', 'coaching institutes', 'universities'],
  health: ['multispeciality hospitals', 'nursing colleges', 'medical colleges', 'physiotherapy centres', 'rehabilitation centres'],
  real: ['real estate developers', 'builders', 'interior designers', 'architects', 'real estate agents'],
  drone: ['mining companies', 'solar power plants', 'infrastructure construction companies', 'agriculture FPO', 'surveyors'],
  defence: ['defence training institutes', 'police training academies', 'NCC units'],
  vr: ['event management companies', 'advertising agencies', 'museums', 'shopping malls', 'automobile showrooms'],
};

export const ideasFor = (category = '') => {
  const c = category.toLowerCase();
  const key = Object.keys(CUSTOMER_IDEAS).find((k) => c.includes(k)) ?? 'vr';
  return CUSTOMER_IDEAS[key];
};

// kinds of organisations OpenStreetMap can list (same words as the server)
const OSM_WORDS = [
  /\b(schools?|cbse|icse|k-?12|pre-?school|play ?school|kindergarten)\b/i,
  /\b(colleges?|univer[cs]it(y|ies)|institutes?|polytechnic|engineering|medical college|nursing)\b/i,
  /\b(coaching|tuition|training (centre|center)s?|academ(y|ies)|skill)\b/i,
  /\b(hospitals?|multi-?speciality|healthcare|medical)\b/i,
  /\b(clinics?|diagnostic|dental|dentists?|doctors?|physiotherapy|nursing homes?)\b/i,
  /\b(construction|contractors?|civil engineering|infrastructure)\b/i,
  /\b(real ?estate|builders?|developers?|property|properties|realtors?|estate agents?)\b/i,
  /\b(architects?|interiors?|interior designers?)\b/i,
  /\b(hotels?|resorts?|hospitality)\b/i,
  /\b(museums?|galler(y|ies)|attractions?|science (centre|center)s?|planetarium)\b/i,
  /\b(malls?|showrooms?|retail|car dealers?)\b/i,
  /\b(events?|exhibitions?|convention|banquet|venues?)\b/i,
  /\b(manufactur\w*|industr(y|ies|ial)|factor(y|ies))\b/i,
  /\b(government|govt|municipal|department|ministry|district office)\b/i,
  /\b(ngos?|non-?profits?|foundations?|charit(y|ies)|trusts?)\b/i,
];
export const onOpenStreetMap = (phrase) => OSM_WORDS.some((re) => re.test(phrase));

const splitList = (text) =>
  String(text ?? '')
    .split(/,|;|\n|\band\b|\//i)
    .map((s) => s.trim().replace(/\.$/, ''))
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .filter((s) => s.length >= 3);

/** Who buys an offering: its "Who buys it" text, or ideas from its category. */
export const customersOf = (offering) => {
  const own = splitList(offering.target_customers);
  return own.length ? own : ideasFor(offering.category ?? offering.name ?? '').slice(0, 3).map((x) => x.charAt(0).toUpperCase() + x.slice(1));
};

export const citiesOf = (text) => splitList(text).slice(0, 8);

const MAX_PER_OFFERING = 4;
const MAX_SEARCHES = 40;

/**
 * The searches Get started will create.
 * Returns { searches, skipped } — skipped = customer types OpenStreetMap can't list
 * (they can still be searched with a Serper or Google key on Find clients).
 */
export function planSearches(offerings, citiesText) {
  const cities = citiesOf(citiesText);
  const searches = [];
  const skipped = new Set();
  for (const o of offerings.filter((x) => x.active !== false)) {
    const kinds = customersOf(o);
    kinds.filter((k) => !onOpenStreetMap(k)).forEach((k) => skipped.add(k));
    for (const query of kinds.filter(onOpenStreetMap).slice(0, MAX_PER_OFFERING)) {
      for (const city of cities) {
        if (searches.some((s) => s.query.toLowerCase() === query.toLowerCase() && s.city.toLowerCase() === city.toLowerCase())) continue;
        searches.push({
          provider: 'osm', query, city, offering_id: o.id, offering_name: o.name,
          max_results: 20, every_days: 7, auto_email: true, active: true, auto: true,
        });
      }
    }
  }
  return { searches: searches.slice(0, MAX_SEARCHES), skipped: [...skipped], cities };
}
