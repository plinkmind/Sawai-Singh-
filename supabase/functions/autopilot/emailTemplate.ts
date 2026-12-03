// GENERATED from supabase/functions/_shared/emailTemplate.ts by npm run sync:shared. Do not edit here.
// One email layout for every email a client receives (bot and team): a clean HTML version
// and the same words as plain text. Pure code, no database.
// deno-lint-ignore-file no-explicit-any

export type Cta = { label: string; url: string };
export type EmailParts = {
  paragraphs: string[]; // greeting first, then the body; no signature
  settings: any; // bot_settings
  cta?: Cta | null;
  optOut?: boolean;
  pixelUrl?: string | null; // open tracking (Gmail sends)
};

export const OPT_OUT = 'If this isn\'t relevant for you, just reply "no" and we won\'t write again.';

const esc = (s: string) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const bareHost = (u: string) => String(u ?? "").trim().replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The person who signs: name, title, company, website · phone. */
export function signatureLines(s: any): string[] {
  const name = String(s?.signer_name || s?.sender_name || s?.bot_signature || "").trim();
  const contact = [bareHost(s?.website ?? ""), String(s?.contact_phone ?? "").trim()].filter(Boolean).join(" · ");
  return [name, String(s?.signer_title ?? "").trim(), String(s?.company_name ?? "").trim(), contact]
    .filter((x, i, all) => x && all.indexOf(x) === i);
}

// links in our own text become clickable (the text is escaped first)
const linkify = (escaped: string) =>
  escaped.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#2563eb">${u}</a>`);

export function renderEmail(o: EmailParts): { html: string; text: string } {
  const paras = o.paragraphs.map((p) => String(p ?? "").trim()).filter(Boolean);
  const sig = signatureLines(o.settings);
  const contactLine = [bareHost(o.settings?.website ?? ""), String(o.settings?.contact_phone ?? "").trim()].filter(Boolean).join(" · ");

  const text = [
    ...paras,
    ...(o.cta ? [`${o.cta.label}: ${o.cta.url}`] : []),
    ["Regards,", ...sig].join("\n"),
    ...(o.optOut ? [OPT_OUT] : []),
  ].join("\n\n");

  const logo = o.settings?.logo_url
    ? `<tr><td style="padding:0 0 20px 0"><img src="${esc(o.settings.logo_url)}" alt="${esc(o.settings?.company_name ?? "")}" height="36" style="height:36px;border:0;display:block"></td></tr>`
    : "";
  const body = paras.map((p) => `<p style="margin:0 0 14px 0">${linkify(esc(p)).replace(/\n/g, "<br>")}</p>`).join("");
  const cta = o.cta
    ? `<p style="margin:6px 0 18px 0"><a href="${esc(o.cta.url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600">${esc(o.cta.label)}</a></p>`
    : "";
  const sigHtml = sig.map((l, i) =>
    i === 0 ? `<strong style="color:#111827">${esc(l)}</strong>`
      : l === contactLine ? `<span style="color:#6b7280">${esc(l)}</span>`
      : `<span style="color:#374151">${esc(l)}</span>`
  ).join("<br>");
  const optOut = o.optOut ? `<p style="margin:22px 0 0 0;font-size:12px;color:#9ca3af">${esc(OPT_OUT)}</p>` : "";
  // a 1×1 image: tells us the email was opened (only for real https addresses)
  const pixel = o.pixelUrl && /^https:\/\/[^\s"<>]+$/.test(o.pixelUrl)
    ? `<img src="${esc(o.pixelUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0">`
    : "";

  const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff"><tr><td style="padding:24px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2937">
${logo}<tr><td>${body}${cta}<p style="margin:18px 0 0 0">Regards,<br>${sigHtml}</p>${optOut}${pixel}</td></tr>
</table></td></tr></table></body></html>`;
  return { html, text };
}

/** Plain text (e.g. an AI reply) → paragraphs, without the AI's own sign-off. */
export function toParagraphs(text: string): string[] {
  const cut = String(text ?? "").replace(/\r/g, "").split(/\n\s*(regards|best regards|warm regards|thanks and regards|sincerely|cheers),?\s*\n/i)[0];
  return cut.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}
