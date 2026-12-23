// Smarter opportunities: reads tender documents (PDF), finds the deadline and budget,
// and (when an AI model is set up) double-checks every new match: "is this really for PlinkMind?"
// deno-lint-ignore-file no-explicit-any
import { aiChat, parseJsonLoose, type AIConfig } from "./ai.ts";

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const IST = 330 * 60000;

// every date written in the text, with where it was found
function findDates(text: string): { ts: number; at: number }[] {
  const out: { ts: number; at: number }[] = [];
  const add = (y: number, m: number, d: number, hh: number, mm: number, at: number) => {
    if (y < 100) y += 2000;
    if (m < 0 || m > 11 || d < 1 || d > 31 || y < 2020 || y > 2100) return;
    out.push({ ts: Date.UTC(y, m, d, hh, mm) - IST, at });
  };
  const time = (s?: string, ampm?: string) => {
    if (!s) return [18, 0]; // no time given → end of the working day
    let [h, mi] = s.split(":").map(Number);
    if (ampm?.toLowerCase() === "pm" && h < 12) h += 12;
    if (ampm?.toLowerCase() === "am" && h === 12) h = 0;
    return [h, mi || 0];
  };
  const T = String.raw`(?:[\s,]*(?:at\s*)?(\d{1,2}:\d{2})(?::\d{2})?\s*(am|pm)?)?`;
  let m: RegExpExecArray | null;
  // 25-Nov-2026 / 25 Nov 2026 / 25-November-2026
  const r1 = new RegExp(String.raw`\b(\d{1,2})[\s\-./]([A-Za-z]{3,9})[\s\-./,]*(\d{4})` + T, "gi");
  while ((m = r1.exec(text))) {
    const mon = MONTHS[m[2].slice(0, 4).toLowerCase()] ?? MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mon === undefined) continue;
    const [hh, mm] = time(m[4], m[5]);
    add(+m[3], mon, +m[1], hh, mm, m.index);
  }
  // Nov 25, 2026
  const r2 = new RegExp(String.raw`\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})` + T, "gi");
  while ((m = r2.exec(text))) {
    const mon = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mon === undefined) continue;
    const [hh, mm] = time(m[4], m[5]);
    add(+m[3], mon, +m[2], hh, mm, m.index);
  }
  // 25/11/2026 or 25-11-2026 (Indian day-first)
  const r3 = new RegExp(String.raw`\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})` + T, "g");
  while ((m = r3.exec(text))) {
    const [hh, mm] = time(m[4], m[5]);
    add(+m[3], +m[2] - 1, +m[1], hh, mm, m.index);
  }
  // 2026-11-25
  const r4 = new RegExp(String.raw`\b(\d{4})-(\d{2})-(\d{2})` + T, "g");
  while ((m = r4.exec(text))) {
    const [hh, mm] = time(m[4], m[5]);
    add(+m[1], +m[2] - 1, +m[3], hh, mm, m.index);
  }
  return out;
}

// Last date to apply: a date next to "closing / last date / due / submission end", else the earliest future date
export function extractDeadline(text: string, now = Date.now()): string | null {
  const t = String(text ?? "").slice(0, 20000);
  const dates = findDates(t).filter((d) => d.ts > now - 86400000 && d.ts < now + 400 * 86400000);
  if (!dates.length) return null;
  const KEY = /(closing|last date|due date|deadline|submission end|bid end|end date|apply by|before|bid submission)/gi;
  let k: RegExpExecArray | null;
  let best: { ts: number; dist: number } | null = null;
  while ((k = KEY.exec(t))) {
    for (const d of dates) {
      const dist = d.at - k.index;
      if (dist >= 0 && dist < 120 && (!best || dist < best.dist)) best = { ts: d.ts, dist };
    }
  }
  const ts = best?.ts ?? Math.min(...dates.filter((d) => d.ts > now).map((d) => d.ts));
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

/** True when the text names a closing / last date and every such date has already passed (a closed tender). */
export function closedAlready(text: string, now = Date.now()): boolean {
  const t = String(text ?? "").slice(0, 20000);
  const dates = findDates(t);
  if (!dates.length) return false;
  const KEY = /(closing date|closing on|closes on|last date|due date|bid end date|bid submission end|submission end date|end date for submission|last day)/gi;
  const near: number[] = [];
  let k: RegExpExecArray | null;
  while ((k = KEY.exec(t))) {
    for (const d of dates) if (d.at - k.index >= 0 && d.at - k.index < 80) near.push(d.ts);
  }
  return near.length > 0 && near.every((ts) => ts < now - 86400000);
}

// "Estimated cost: Rs. 45,00,000" → "₹45,00,000"; "₹ 2.5 crore" → "₹2.5 crore"
export function extractBudget(text: string): string | null {
  const m = String(text ?? "").match(
    /(estimated (?:cost|value)|tender value|contract value|project cost|budget|value of (?:work|tender))[^\d₹]{0,25}(?:₹|rs\.?|inr)?\s?([\d,]+(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr)?/i,
  );
  if (!m) return null;
  const n = m[2].replace(/,$/, "");
  if (n.replace(/[^\d]/g, "").length < 2) return null;
  return `₹${n}${m[3] ? ` ${m[3].toLowerCase().replace(/^cr$/, "crore")}` : ""}`.slice(0, 60);
}

export function extractEmail(text: string): string | null {
  const all = String(text ?? "").match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
  return all.map((e) => e.toLowerCase()).find((e) => !/example\.|noreply|no-reply|donotreply|support@nic|helpdesk|webmaster|cppp-nic|\.(png|jpe?g|gif|webp|svg|css|js)$/.test(e)) ?? null;
}

// ───────────── tender documents (PDF) ─────────────
export function pdfLinks(html: string, pageUrl: string): string[] {
  const base = new URL(pageUrl);
  const out: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].replace(/&amp;/g, "&");
    const label = m[2].replace(/<[^>]+>/g, " ");
    if (!/\.pdf(\?|$)/i.test(href) && !/\b(pdf|nit|tender document|rfp|notice)\b/i.test(label)) continue;
    try {
      const u = new URL(href, base);
      if (u.hostname === base.hostname && /^https?:$/.test(u.protocol) && !out.includes(u.href)) out.push(u.href);
    } catch { /* bad link */ }
  }
  return out.slice(0, 3);
}

export async function readPdf(url: string, ua: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": ua, Accept: "application/pdf" }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`document answered ${res.status}`);
  if (!/pdf|octet-stream/i.test(res.headers.get("content-type") ?? "pdf")) throw new Error("not a PDF");
  // Reading a PDF is the heaviest thing the finder does (memory and CPU), so: small documents only,
  // stop downloading past 2.5 MB, read the first 5 pages (dates, budget and contact are near the start)
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > 2_500_000) { try { await res.body?.cancel(); } catch { /* closed */ } throw new Error("document too large"); }
  const reader = res.body?.getReader();
  if (!reader) throw new Error("empty document");
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2_500_000) { try { await reader.cancel(); } catch { /* closed */ } throw new Error("document too large"); }
    parts.push(value);
  }
  const buf = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.length; }
  const { getDocumentProxy } = await import("npm:unpdf@1.9.1");
  const pdf = await getDocumentProxy(buf);
  try {
    let text = "";
    for (let i = 1; i <= Math.min(5, pdf.numPages) && text.length < 8000; i++) {
      const page = await pdf.getPage(i);
      // deno-lint-ignore no-explicit-any
      const content: any = await page.getTextContent();
      // deno-lint-ignore no-explicit-any
      text += " " + content.items.map((x: any) => x.str ?? "").join(" ");
      page.cleanup?.();
    }
    return text.replace(/\s+/g, " ").trim().slice(0, 8000);
  } finally {
    // deno-lint-ignore no-explicit-any
    try { await (pdf as any).destroy?.(); } catch { /* freed already */ }
  }
}

// ───────────── AI matching ─────────────
// One model does three jobs in one call: is this a real chance to sell (qualification),
// which offering does it fit, even when it is described in other words (semantic matching),
// and what are the deadline, budget, buyer and contact (analysis).
export type AiVerdict = {
  fit: "yes" | "maybe" | "no"; reason: string; deadline: string | null; budget: string | null; email: string | null;
  offering_id: string | null; buyer: string | null;
};

export async function aiCheck(ai: AIConfig, item: { title: string; summary: string }, offerings: any[], company: string, where = "India"): Promise<AiVerdict | null> {
  const shown = offerings.slice(0, 12);
  const list = shown.map((o, i) => `${i + 1}. ${o.name}${o.category ? ` (${o.category})` : ""}: ${String(o.description ?? "").slice(0, 200)}${o.target_customers ? ` Buyers: ${String(o.target_customers).slice(0, 120)}` : ""}`).join("\n");
  const raw = await aiChat(ai, [
    {
      role: "system",
      content:
        `You screen business opportunities for ${company}, which sells in: ${where}. Its offerings:\n${list}\n\n` +
        "You are strict: the team only wants opportunities worth their time. " +
        '"yes" ONLY when an identifiable organisation or person is actively trying to buy, hire or procure something one of these offerings delivers, NOW: ' +
        "an open tender, RFP/RFQ/EOI, a posted requirement or a direct request for a vendor. Judge by meaning, not exact words. " +
        '"maybe" when it is a buying request but the fit with the offerings is partial, or the buyer is unclear. ' +
        '"no" for everything else: news, announcements, launches, events, opinion, policy or budget statements, market reports, ' +
        "a project already awarded or finished, a tender whose deadline has passed, job vacancies, courses, admissions, a competitor's own " +
        "news or ads, directories and listings, or a need for something we don't sell. When in doubt between yes and maybe, choose maybe. " +
        'Answer ONLY JSON: {"fit":"yes|maybe|no","offering":number of the best matching offering or null,"reason":"max 15 words",' +
        '"buyer":"name of the organisation that wants to buy, or null","deadline":"YYYY-MM-DD or null","budget":"amount with currency or null","email":"contact email written in the text, or null"}',
    },
    { role: "user", content: `Title: ${item.title}\nDetails: ${String(item.summary ?? "").slice(0, 2500)}` },
  ], { json: true, maxTokens: 220, timeoutMs: 20000 });
  const j = parseJsonLoose(raw);
  if (!j || !["yes", "maybe", "no"].includes(j.fit)) return null;
  const d = typeof j.deadline === "string" && /^\d{4}-\d{2}-\d{2}/.test(j.deadline) ? new Date(`${j.deadline.slice(0, 10)}T18:00:00+05:30`) : null;
  const n = Number(j.offering);
  return {
    fit: j.fit,
    reason: String(j.reason ?? "").slice(0, 200),
    deadline: d && !isNaN(d.getTime()) && d.getTime() > Date.now() - 86400000 ? d.toISOString() : null,
    budget: typeof j.budget === "string" && /\d/.test(j.budget) ? j.budget.slice(0, 60) : null,
    email: typeof j.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(j.email) ? j.email.toLowerCase() : null,
    offering_id: Number.isInteger(n) && n >= 1 && n <= shown.length ? shown[n - 1].id ?? null : null,
    buyer: typeof j.buyer === "string" && j.buyer.trim().length >= 2 && !/^(null|none|unknown|n\/a)$/i.test(j.buyer.trim()) ? j.buyer.trim().slice(0, 150) : null,
  };
}
