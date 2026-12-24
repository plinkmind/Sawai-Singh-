// "Connect Brevo" on Business profile: checks the key and the sender with Brevo BEFORE saving, so a
// company finds out now, in plain words, instead of through failed emails later.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type BrevoInput = { key: string; sender: string; name: string };

export function brevoInput(b: Record<string, unknown> | null): BrevoInput | { error: string } {
  const key = String(b?.key ?? "").trim();
  const sender = String(b?.sender_email ?? "").trim().toLowerCase();
  const name = String(b?.sender_name ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!EMAIL_RE.test(sender)) return { error: "Enter the email address your emails should come from." };
  if (/^xsmtpsib-/i.test(key)) return { error: "That is an SMTP key. In Brevo open SMTP & API → API keys and create an API key (it starts with xkeysib-)." };
  if (key.length < 20 || /\s/.test(key)) return { error: "Paste your Brevo API key (it starts with xkeysib-)." };
  return { key, sender, name };
}

/** null = the key works and the sender is verified; otherwise what to do about it. */
export async function brevoProblem(v: BrevoInput, get: typeof fetch = fetch): Promise<string | null> {
  let res: Response;
  try {
    res = await get("https://api.brevo.com/v3/senders", { headers: { "api-key": v.key, accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  } catch {
    return "Brevo could not be reached. Try again in a minute.";
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const why = String(data?.message ?? "");
    if (/ip address|authori[sz]ed ip/i.test(why)) return "Brevo blocks requests from new servers on your account. In Brevo open Security → Authorised IPs and switch the block off for API keys, then try again.";
    if (res.status === 401) return "Brevo refused this key. Create a new one in Brevo → SMTP & API → API keys, and paste all of it.";
    return `Brevo answered: ${why || res.status}`;
  }
  const mine = (Array.isArray(data?.senders) ? data.senders : []).find((x: { email?: string }) => String(x?.email ?? "").toLowerCase() === v.sender);
  if (!mine) return `${v.sender} is not a sender in this Brevo account. Add it in Brevo → Senders, domains → Senders, click the link Brevo emails you, then try again.`;
  if (mine.active === false) return `${v.sender} is not verified yet. Click the link in the email Brevo sent to that address, then try again.`;
  return null;
}
