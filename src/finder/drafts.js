// Ready-to-send message for an opportunity. Edit the wording here.
// this app's address, for links in emails (the chat booking page)
const siteUrl = () => window.location.origin.replace(/\/$/, '');

const firstSentence = (s) => {
  const t = (s ?? '').trim();
  const m = t.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : t).trim();
};

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);

// link that opens the chatbot straight into call booking (tracked as "opp")
export const bookingLink = () => `${siteUrl()}/chat?page=opp&start=${encodeURIComponent('Book a call')}`;

// Everything comes from the client's own settings and offerings (Settings → Bot knowledge, Business profile).
export function draftFor(opp, offering, settings, yourName) {
  const title = short(opp.title ?? '', 90);
  const company = (settings?.company_name ?? '').trim() || 'our team';
  const pitch = offering?.description
    ? firstSentence(offering.description)
    : offering?.name
      ? `${offering.name}, tailored to what you need.`
      : 'solutions tailored to organisations like yours.';
  const signer = (yourName || settings?.sender_name || company).trim();
  const contactLine = [settings?.website, settings?.contact_phone].filter(Boolean).join(' · ');

  // an organisation from an organisation search didn't post a requirement: introduce the company instead
  const prospect = opp.kind === 'prospect';
  const org = (opp.org_name || title).split(' — ')[0];
  const subject = prospect
    ? short(`${offering?.name ?? company} for ${org}`, 110)
    : short(`${title} — ${company}`, 110); // same style as the bot's emails
  const body = [
    'Hello,',
    '',
    prospect
      ? `I'm reaching out because ${org} could benefit from ${offering?.name ?? `what ${company} offers`}.`
      : `We came across your requirement "${title}"${host(opp.url) ? ` on ${host(opp.url)}` : ''} and wanted to reach out.`,
    '',
    `${company} ${offering?.name ? `offers ${offering.name}: ` : 'provides '}${pitch}`,
    '',
    `Could we have a short 15-minute call to understand what you need? You can pick a time that suits you here: ${bookingLink()}`,
    '',
    'Regards,',
    signer,
    [company !== signer ? company : '', contactLine].filter(Boolean).join(' · '),
    '',
    'If this isn\'t relevant, just reply "no" and we won\'t contact you again.',
  ].filter((line, k, all) => !(line === '' && all[k - 1] === '')).join('\n');

  // shorter version for replying on the website / platform itself (no email)
  const reply = [
    `Hi! ${company} can help with this. ${pitch}`,
    `Happy to share examples and a quote — book a 15-minute call: ${bookingLink()}`,
  ].join('\n\n');

  return { subject, body, reply };
}

/** Google Alerts searches to create, from the client's own offerings (one alert = one RSS feed to add as a source). */
export function alertIdeas(offerings = []) {
  return offerings.filter((o) => o?.name).slice(0, 8).map((o) => {
    const words = [o.name, ...String(o.keywords ?? '').split(',')].map((w) => w.trim()).filter(Boolean).slice(0, 2);
    const terms = words.flatMap((w) => [`"${w}" tender`, `"${w}" RFP`, `"looking for" "${w}"`, `"${w}" required`]);
    return { offering: o.name, terms: [...new Set(terms)].slice(0, 6) };
  });
}
