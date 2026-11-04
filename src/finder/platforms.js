// Ready-made platforms you can connect with one click (Opportunities → Sources).
// "webpage" = the finder watches a public listing page for new items; "follow" = it also reads each new item's page.
// To add another platform, copy one entry and change the address.
export const PLATFORMS = [
  {
    preset: 'idex',
    name: 'iDEX — Defence challenges',
    blurb: 'Ministry of Defence innovation challenges (DISC, Open Challenge, ADITI, DRISHTI). Each new challenge page is read for its problem statements.',
    kind: 'webpage',
    url: 'https://idex.gov.in/challenges',
    follow: true,
    tags: ['Defence', 'VR training', 'Drones'],
  },
  {
    preset: 'cppp',
    name: 'CPPP — Central Govt tenders',
    blurb: 'Latest active tenders from all central and state portals, collected by the Central Public Procurement Portal (eprocure.gov.in).',
    kind: 'webpage',
    url: 'https://eprocure.gov.in/cppp/latestactivetendersnew/cpppdata',
    follow: false,
    tags: ['Tenders', 'All sectors'],
  },
  {
    preset: 'defproc',
    name: 'Defence eProcurement',
    blurb: 'Latest tenders on the Ministry of Defence eProcurement portal home page (defproc.gov.in).',
    kind: 'webpage',
    url: 'https://defproc.gov.in/nicgep/app',
    follow: false,
    tags: ['Defence', 'Tenders'],
  },
  {
    preset: 'nicep',
    name: 'Central eProcurement (NIC)',
    blurb: 'Latest tenders of central ministries and PSUs on the NIC eProcurement home page (eprocure.gov.in/eprocure/app).',
    kind: 'webpage',
    url: 'https://eprocure.gov.in/eprocure/app',
    follow: false,
    tags: ['Tenders', 'PSUs'],
  },
  {
    preset: 'api',
    name: 'Connect an API',
    blurb: 'Use any platform that gives you an API key (news, search, tender or job APIs). Paste the key; results are matched to your offerings.',
    kind: 'api',
    url: '',
    follow: false,
    tags: ['API key', 'Any platform'],
  },
  {
    preset: 'any',
    name: 'Any website page',
    blurb: 'Watch any public page that lists tenders, challenges, requirements or projects. New items are matched to your offerings.',
    kind: 'webpage',
    url: '',
    follow: false,
    tags: ['Custom'],
  },
];

// State eProcurement portals (NIC GePNIC). Each home page has a public "Latest Tenders" list.
// Checked Nov 2026; Maharashtra's portal does not allow automated reading, so it isn't listed.
export const STATE_PORTALS = [
  { code: 'up', name: 'Uttar Pradesh', url: 'https://etender.up.nic.in/nicgep/app' },
  { code: 'rj', name: 'Rajasthan', url: 'https://eproc.rajasthan.gov.in/nicgep/app' },
  { code: 'mp', name: 'Madhya Pradesh', url: 'https://mptenders.gov.in/nicgep/app' },
  { code: 'dl', name: 'Delhi', url: 'https://govtprocurement.delhi.gov.in/nicgep/app' },
  { code: 'hr', name: 'Haryana', url: 'https://etenders.hry.nic.in/nicgep/app' },
  { code: 'pb', name: 'Punjab', url: 'https://eproc.punjab.gov.in/nicgep/app' },
  { code: 'uk', name: 'Uttarakhand', url: 'https://uktenders.gov.in/nicgep/app' },
  { code: 'kl', name: 'Kerala', url: 'https://etenders.kerala.gov.in/nicgep/app' },
  { code: 'tn', name: 'Tamil Nadu', url: 'https://tntenders.gov.in/nicgep/app' },
  { code: 'wb', name: 'West Bengal', url: 'https://wbtenders.gov.in/nicgep/app' },
  { code: 'od', name: 'Odisha', url: 'https://tendersodisha.gov.in/nicgep/app' },
];

// Ready-made API settings. Pick one in "Connect an API", paste your key, and test.
// {query} in the address is replaced by your search words (one search per comma).
// Check each provider's plan and terms: some free plans are for testing only or have daily limits.
export const API_TEMPLATES = [
  {
    id: 'custom',
    name: 'Custom API',
    hint: 'Any API that returns JSON. Put {query} in the address where the search words go.',
    url: 'https://',
    auth: 'header', auth_name: 'X-API-Key', every_hours: 3,
  },
  {
    id: 'gnews',
    name: 'GNews (news search)',
    hint: 'News articles from many sources. Free plan has a daily request limit. Get a key at gnews.io.',
    url: 'https://gnews.io/api/v4/search?q={query}&lang=en&country=in&max=25&sortby=publishedAt',
    auth: 'query', auth_name: 'apikey', every_hours: 6,
  },
  {
    id: 'newsapi',
    name: 'NewsAPI.org (news search)',
    hint: 'News search. Note: the free Developer plan is for development only; production use needs a paid plan.',
    url: 'https://newsapi.org/v2/everything?q={query}&language=en&sortBy=publishedAt&pageSize=50',
    auth: 'header', auth_name: 'X-Api-Key', every_hours: 6,
  },
  {
    id: 'serpapi',
    name: 'SerpApi (Google results)',
    hint: 'Google search results through SerpApi. Small free plan, so it is checked once a day.',
    url: 'https://serpapi.com/search.json?engine=google&q={query}&gl=in&hl=en&num=20',
    auth: 'query', auth_name: 'api_key', every_hours: 24,
  },
  {
    id: 'freelancer',
    name: 'Freelancer.com (with your token)',
    hint: 'Freelancer projects using your own OAuth token from the Freelancer developer portal.',
    url: 'https://www.freelancer.com/api/projects/0.1/projects/active/?query={query}&limit=50&full_description=true',
    auth: 'header', auth_name: 'freelancer-oauth-v1', every_hours: 3,
    url_template: 'https://www.freelancer.com/projects/{seo_url}',
  },
  {
    id: 'serper',
    name: 'Serper (Google web search)',
    hint: 'Google search results for buying words, e.g. "looking for VR lab vendor" — any site, last 7 days. 2,500 free searches, no card. Key at serper.dev.',
    url: 'https://google.serper.dev/search',
    method: 'POST',
    body: '{"q": "{query}", "gl": "in", "hl": "en", "num": 20, "tbs": "qdr:w"}',
    auth: 'header', auth_name: 'X-API-KEY', every_hours: 12,
    items_path: 'organic',
    map: { title: 'title', url: 'link', summary: 'snippet', date: 'date' },
  },
  {
    id: 'serper_news',
    name: 'Serper (Google News)',
    hint: 'Google News: tenders, new projects, expansions ("new hospital", "VR lab inaugurated"). Same Serper key.',
    url: 'https://google.serper.dev/news',
    method: 'POST',
    body: '{"q": "{query}", "gl": "in", "hl": "en", "num": 20, "tbs": "qdr:w"}',
    auth: 'header', auth_name: 'X-API-KEY', every_hours: 12,
    items_path: 'news',
    map: { title: 'title', url: 'link', summary: 'snippet', date: 'date' },
  },
  {
    id: 'serpapi_jobs',
    name: 'Google Jobs via SerpApi (Indeed, LinkedIn, Naukri… hiring signals)',
    hint: 'Job posts collected by Google from Indeed, LinkedIn, Naukri, Wellfound and company career pages. A company hiring "VR developer" or "3D visualiser" may outsource the work to you. Search words e.g. "Unity VR developer, 3D walkthrough".',
    url: 'https://serpapi.com/search.json?engine=google_jobs&q={query}&location=India&hl=en',
    auth: 'query', auth_name: 'api_key', every_hours: 24,
    items_path: 'jobs_results',
    map: { title: 'title', url: 'share_link|apply_options.0.link', summary: 'description', company: 'company_name' },
  },
  {
    id: 'indiamart',
    name: 'IndiaMART (your enquiries & buy leads)',
    hint: 'For paid IndiaMART sellers. seller.indiamart.com → Lead Manager → ⋮ → Import/Export Leads → Pull API → Generate Key. Every enquiry comes in with name, phone and email, and the Autopilot bot replies to it.',
    url: 'https://mapi.indiamart.com/wservce/crm/crmListing/v2/?start_time={from_ist}&end_time={to_ist}',
    auth: 'query', auth_name: 'glusr_crm_key', every_hours: 1,
    items_path: 'RESPONSE',
    map: { title: 'SUBJECT|QUERY_PRODUCT_NAME', summary: 'QUERY_MESSAGE', date: 'QUERY_TIME', id: 'UNIQUE_QUERY_ID', email: 'SENDER_EMAIL', phone: 'SENDER_MOBILE', name: 'SENDER_NAME', company: 'SENDER_COMPANY' },
    url_template: 'https://seller.indiamart.com/leadmanager/#{UNIQUE_QUERY_ID}',
    trust_all: true,
  },
];
