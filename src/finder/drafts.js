// Ready-to-send message for an opportunity. Edit the wording here.
import { siteUrl } from '../outreach/sequences';

const firstSentence = (s) => {
  const t = (s ?? '').trim();
  const m = t.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : t).trim();
};

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);

// link that opens the chatbot straight into call booking (tracked as "opp")
export const bookingLink = () => `${siteUrl()}/chat?page=opp&start=${encodeURIComponent('Book a call')}`;

export function draftFor(opp, offering, settings, yourName) {
  const title = short(opp.title ?? '', 90);
  const pitch = offering?.description
    ? firstSentence(offering.description)
    : 'immersive AR, VR and XR solutions for education, real estate, healthcare, drones and brand experiences.';
  const fromSettings = settings?.sender_name && settings.sender_name.trim().toLowerCase() !== 'plinkmind' ? settings.sender_name : '';
  const signer = (yourName || fromSettings || 'The PlinkMind team').trim();
  const contactLine = [settings?.website || 'https://plinkmind.world', settings?.contact_phone].filter(Boolean).join(' · ');

  // an organisation from "Find clients" didn't post a requirement: introduce PlinkMind instead
  const prospect = opp.kind === 'prospect';
  const org = (opp.org_name || title).split(' — ')[0];
  const subject = prospect
    ? short(`${offering?.name ?? 'Immersive AR / VR solutions'} for ${org}`, 110)
    : short(`Regarding your requirement: ${title}`, 110);
  const body = [
    'Hello,',
    '',
    prospect
      ? `I'm reaching out because ${org} could benefit from ${offering?.name ?? 'immersive AR / VR solutions'}.`
      : `We came across your requirement "${title}"${host(opp.url) ? ` on ${host(opp.url)}` : ''} and wanted to reach out.`,
    '',
    `PlinkMind ${offering?.name ? `offers ${offering.name}: ` : 'builds '}${pitch.replace(/^PlinkMind\s+/i, '')}`,
    '',
    `Could we have a short 15-minute call to understand what you need? You can pick a time that suits you here: ${bookingLink()}`,
    '',
    'Regards,',
    signer,
    `PlinkMind · ${contactLine}`,
    '',
    'If this isn\'t relevant, just reply "no" and we won\'t contact you again.',
  ].join('\n');

  // shorter version for replying on the website / platform itself (no email)
  const reply = [
    `Hi! PlinkMind can help with this. ${pitch}`,
    `Happy to share examples and a quote — book a 15-minute call: ${bookingLink()}`,
  ].join('\n\n');

  return { subject, body, reply };
}

// Google Alerts searches to create (one alert = one RSS feed to add as a source)
export const ALERT_IDEAS = [
  { offering: 'Education', terms: ['"VR lab" tender', '"virtual reality lab" school', '"AR VR lab" tender', '"smart classroom" tender', '"Atal Tinkering Lab" VR'] },
  { offering: 'Real Estate', terms: ['"360 virtual tour" builder', '"3D walkthrough" real estate', '"virtual site visit" property', '"sample flat" virtual tour'] },
  { offering: 'Drone', terms: ['"drone survey" tender', '"drone services" tender', '"aerial survey" tender', '"drone mapping" required'] },
  { offering: 'Healthcare', terms: ['"VR medical training"', '"simulation lab" medical college tender', '"skill lab" nursing tender'] },
  { offering: 'VR / XR', terms: ['"AR experience" brand launch India', '"AR filter" campaign agency', '"VR experience" event India', '"metaverse" event agency India'] },
];
