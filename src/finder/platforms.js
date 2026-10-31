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
    blurb: 'Latest active tenders on the Central Public Procurement Portal (eprocure.gov.in).',
    kind: 'webpage',
    url: 'https://eprocure.gov.in/eprocure/app?page=FrontEndLatestActiveTenders&service=page',
    follow: false,
    tags: ['Tenders', 'All sectors'],
  },
  {
    preset: 'defproc',
    name: 'Defence eProcurement',
    blurb: 'Latest active tenders from the Ministry of Defence eProcurement portal (defproc.gov.in).',
    kind: 'webpage',
    url: 'https://defproc.gov.in/nicgep/app?page=FrontEndLatestActiveTenders&service=page',
    follow: false,
    tags: ['Defence', 'Tenders'],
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
