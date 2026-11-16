// Turns a source's technical error into one plain sentence, and says whose problem it is.
// The original text stays available (shown on hover and in Test).
//   who: 'site' = the other side (nothing to fix here)   'key' = a key or account detail   'setup' = something to change here
const RULES = [
  [/robots\.txt/i, 'site', 'This site does not allow automated reading of this page.'],
  [/closed the connection|connection closed|error sending request|connection (reset|refused)|tls|certificate/i, 'site', 'The site closed the connection to our server. It may not accept automated reading.'],
  [/did not answer in time|timed? ?out|abort/i, 'site', 'The site did not answer in time.'],
  [/dns|not known|no such host|failed to lookup/i, 'setup', 'The address could not be found. Check it for a typo.'],
  [/\b(401|403)\b.*key|check the (api|serper) key|add the api key|needs the serper key/i, 'key', 'The key is missing or was refused. Paste it again.'],
  [/not enough credits|quota|rate.?limit|\b429\b|too many requests/i, 'key', 'The platform says the plan’s limit is used up. It works again when the limit resets.'],
  [/answered (401|403)|\b(401|403)\b/i, 'site', 'The site refused access (it wants a login or blocks automated reading).'],
  [/answered 404|\b404\b/i, 'setup', 'The page no longer exists at this address.'],
  [/answered 5\d\d|\b5\d\d\b/i, 'site', 'The site had an error of its own. It is tried again later.'],
  [/did not return json|could not find a list|no list found|could not tell which field/i, 'setup', 'The platform answered, but not in the expected form. Press Test to see what came back.'],
  [/not a web page|too large/i, 'setup', 'This address is not a page that can be read.'],
];

export function plainError(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  for (const [re, who, say] of RULES) if (re.test(text)) return { who, say, raw: text };
  return { who: 'setup', say: text.length > 140 ? `${text.slice(0, 140)}…` : text, raw: text };
}

/** Groups failing sources by reason, biggest group first: [{ say, who, sources: [name…] }]. */
export function groupProblems(rows) {
  const groups = new Map();
  for (const r of rows) {
    const e = plainError(r.last_error);
    if (!e) continue;
    const g = groups.get(e.say) ?? { say: e.say, who: e.who, raw: e.raw, sources: [] };
    g.sources.push(r.name);
    groups.set(e.say, g);
  }
  return [...groups.values()].sort((a, b) => b.sources.length - a.sources.length);
}
