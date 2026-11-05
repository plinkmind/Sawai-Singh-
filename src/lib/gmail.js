// ─────────────────────────────────────────────────────────────
// Gmail helpers — open a ready-to-send email in Gmail.
//
// gmailComposeUrl({ to, subject, body }) gives a link that opens Gmail's
// "New message" window with everything filled in. Nothing is sent until
// you press Send in Gmail, from whichever Google account you're signed in to.
// ─────────────────────────────────────────────────────────────

// Gmail ignores very long links, so the body is shortened to stay safe.
const MAX_URL_LENGTH = 1900;

export function gmailComposeUrl({ to = '', subject = '', body = '' }) {
  const make = (text) =>
    'https://mail.google.com/mail/?view=cm&fs=1' +
    `&to=${encodeURIComponent(to)}` +
    `&su=${encodeURIComponent(subject)}` +
    (text ? `&body=${encodeURIComponent(text)}` : '');

  let text = body;
  let url = make(text);
  while (url.length > MAX_URL_LENGTH && text.length > 0) {
    text = `${text.slice(0, Math.floor(text.length * 0.85)).trimEnd()}…`;
    if (text.length < 40) text = '';
    url = make(text);
  }
  return url;
}

/** True for personal Gmail / Googlemail addresses. */
export const isGmailAddress = (email) => /@(gmail|googlemail)\.com$/i.test(String(email ?? '').trim());
