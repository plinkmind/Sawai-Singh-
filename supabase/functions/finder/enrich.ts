// Contact enrichment: the second step, separate from discovery.
//
// Discovery saves every relevant opportunity, with or without a contact. This step
// then looks for the buyer's official contact details, a few opportunities per run,
// best matches first:
//   1. the opportunity's own page (and its tender document, if it has one)
//   2. the buyer's own website → its contact page          (never for news sites or marketplaces)
//   3. the AI model, when connected: who is the buyer, and is a contact written in the text
//
// Rules it keeps:
//   • an address is only used when it is published for this purpose; a news site's
//     own newsroom address is never taken as the buyer's contact
//   • every email is checked (does the domain receive mail?) before it is saved
//   • after two tries without a result the opportunity is marked "no contact found",
//     so the same pages are not read again and again. It stays on the Opportunities page.
// deno-lint-ignore-file no-explicit-any
import { fetchHtml, pageText } from "./web.ts";
import { extractEmail, pdfLinks, readPdf } from "./smart.ts";
import { extractContacts } from "./match.ts";
import { checkEmail, domainOf, findEmails, pickEmail, readOrgSite } from "./prospects.ts";

const PDF_UA = "Mozilla/5.0 (compatible; PlinkMindBot/1.0; +https://plinkmind.world)";
export const MAX_ENRICH_ATTEMPTS = 2;

// Sites that write about, or list, many organisations. Their own contact details are never the buyer's.
const THIRD_PARTY = /(^|\.)(bing|google|msn|yahoo|linkedin|facebook|instagram|twitter|x|reddit|quora|youtube|medium|substack|freelancer|upwork|fiverr|guru|peopleperhour|indiamart|justdial|tradeindia|alibaba|tendersontime|tenderdetail|tendertiger|bidassist|tender247|tendersinfo|globaltenders|biddetail)\.[a-z.]{2,6}$/i;

export const isThirdParty = (host: string) => THIRD_PARTY.test(host);

/** Only ordinary public web addresses are read (never an IP address or an internal name). */
export function publicUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    return /^https?:$/.test(u.protocol) && h.includes(".") && !/^[\d.]+$/.test(h) && !h.includes(":")
      && !/(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h) && !u.username;
  } catch {
    return false;
  }
}

const sameSite = (email: string, host: string) => {
  const d = email.split("@")[1] ?? "";
  return !!d && (d === host || host.endsWith(`.${d}`) || d.endsWith(`.${host}`));
};

/**
 * Picks the buyer's contact out of a page's text.
 * news = the page is a news article or a marketplace: an address on the page's own
 * domain belongs to the publisher, so it is skipped, and phone numbers are not trusted.
 */
export function contactFromText(text: string, host: string, news: boolean): { email: string | null; phone: string | null } {
  if (!news) {
    const c = extractContacts(text);
    return { email: extractEmail(text) ?? c.email, phone: c.phone };
  }
  const outside = findEmails(text).filter((e) => !sameSite(e, host) && !isThirdParty(e.split("@")[1] ?? ""));
  return { email: outside.length ? extractEmail(outside.join(" ")) : null, phone: null };
}

export type EnrichDeps = {
  pdfBudget?: { pdf: number };   // tender documents this run may still read (shared with the source reading)
  db: any;
  hunterKey?: string | null;
  // asks the AI who the buyer is; returns null when no model is connected
  ask?: (item: { title: string; summary: string }) => Promise<{ buyer: string | null; email: string | null } | null>;
  beat?: (what: string) => Promise<void> | void;
};

// deno-lint-ignore no-explicit-any
export async function enrichOne(opp: any, deps: EnrichDeps, sourceKind: string | null): Promise<Record<string, unknown>> {
  const host = domainOf(opp.url ?? "");
  // news feeds and marketplaces point at pages written by someone other than the buyer
  const news = sourceKind === "rss" || sourceKind === "freelancer" || isThirdParty(host);
  let email: string | null = null;
  let phone: string | null = null;
  let source: string | null = null;
  let buyer: string | null = null;
  let text = `${opp.title ?? ""} ${opp.summary ?? ""}`;

  if (publicUrl(opp.url ?? "") && sourceKind !== "freelancer") {
    try {
      const html = await fetchHtml(opp.url);
      text = `${text} ${pageText(html)}`.slice(0, 12000);
      if (!news) {
        for (const pdf of pdfLinks(html, opp.url).slice(0, 1)) {
          if (deps.pdfBudget && deps.pdfBudget.pdf <= 0) break;
          if (deps.pdfBudget) deps.pdfBudget.pdf--;
          try { text = `${text} ${await readPdf(pdf, PDF_UA)}`.slice(0, 16000); } catch { /* document not readable */ }
        }
      }
      const c = contactFromText(text, host, news);
      email = c.email;
      phone = c.phone;
      if (email) source = "page";
    } catch { /* the page can't be read (blocked, gone): try the other steps */ }
  }

  // the buyer's own website: its contact page usually has the official address
  if (!email && !news && host && publicUrl(`https://${host}`)) {
    try {
      const site = await readOrgSite(new URL(opp.url).origin);
      email = pickEmail(site.emails, host);
      phone = phone ?? site.phones[0] ?? null;
      buyer = site.name || null;
      if (email) source = "website";
    } catch { /* site not readable */ }
  }

  if (!email && deps.ask) {
    try {
      const v = await deps.ask({ title: String(opp.title ?? ""), summary: text });
      buyer = v?.buyer ?? buyer;
      // only an address that is literally written in the text is accepted
      if (v?.email && text.toLowerCase().includes(v.email) && !(news && sameSite(v.email, host))) { email = v.email; source = "page"; }
    } catch { /* AI not reachable */ }
  }

  let status: string | null = null;
  if (email) {
    status = await checkEmail(email, { hunterKey: deps.hunterKey, hunterLeft: { credits: 0 }, trusted: source === "website" || !news }).catch(() => null);
    if (status === "invalid") { email = null; status = null; }
  }
  const attempts = Number(opp.enrich_attempts ?? 0) + 1;
  const found = !!email || !!phone;
  const patch: Record<string, unknown> = {
    enrich_attempts: attempts,
    enriched_at: new Date().toISOString(),
    contact_status: found ? "found" : attempts >= MAX_ENRICH_ATTEMPTS ? "not_found" : "pending",
  };
  if (email) Object.assign(patch, { contact_email: email, email_status: status, email_source: source });
  if (phone && !opp.contact_phone) patch.contact_phone = phone;
  if (buyer && !opp.org_name) patch.org_name = buyer.slice(0, 200);
  // the Autopilot had set this aside for having no email: now it can write to them
  if (email && opp.bot_stage === "no_email") patch.bot_stage = null;
  return patch;
}

/** Enriches the opportunities still waiting for a contact, best matches first. */
export async function enrichPending(deps: EnrichDeps, opts: { limit?: number; budgetMs?: number } = {}) {
  const started = Date.now();
  const { data: todo, error } = await deps.db.from("opportunities")
    .select("id, url, title, summary, source_id, contact_email, contact_phone, org_name, enrich_attempts, bot_stage, match_score")
    .eq("contact_status", "pending").eq("status", "new")
    // fewest tries first: one that was cut off (its page stopped the worker) goes behind the others
    .order("enrich_attempts", { ascending: true }).order("match_score", { ascending: false })
    .limit(opts.limit ?? 6);
  // the columns come with 025_discovery.sql; before it is run there is simply nothing to enrich
  if (error) return { checked: 0, found: 0, not_found: 0, note: error.message };
  const rows = todo ?? [];
  const ids = [...new Set(rows.map((r: any) => r.source_id).filter(Boolean))];
  const { data: srcs } = ids.length ? await deps.db.from("opportunity_sources").select("id, kind").in("id", ids) : { data: [] };
  const kindOf = new Map<string, string>((srcs ?? []).map((s: any) => [s.id, s.kind]));

  let found = 0;
  let notFound = 0;
  let checked = 0;
  for (const opp of rows) {
    if (Date.now() - started > (opts.budgetMs ?? 45000)) break;
    await deps.beat?.(`Contact for: ${String(opp.title ?? "").slice(0, 80)}`);
    // Counted BEFORE reading: if this page or document is so heavy that Supabase stops the worker,
    // the next run doesn't start with it again (it used to, and every run died on the same item).
    const tries = Number(opp.enrich_attempts ?? 0);
    if (tries >= MAX_ENRICH_ATTEMPTS) {
      await deps.db.from("opportunities").update({ contact_status: "not_found", enriched_at: new Date().toISOString() }).eq("id", opp.id);
      notFound++;
      continue;
    }
    await deps.db.from("opportunities").update({ enrich_attempts: tries + 1 }).eq("id", opp.id);
    const patch = await enrichOne(opp, deps, kindOf.get(opp.source_id) ?? null);
    await deps.db.from("opportunities").update(patch).eq("id", opp.id);
    checked++;
    if (patch.contact_status === "found") found++;
    if (patch.contact_status === "not_found") notFound++;
  }
  return { checked, found, not_found: notFound };
}
