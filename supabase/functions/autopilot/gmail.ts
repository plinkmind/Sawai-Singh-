// GENERATED from supabase/functions/_shared/gmail.ts by npm run sync:shared. Do not edit here.
// Gmail for the sales bot: send from the owner's Gmail and read the client's replies.
// Uses the Gmail API over HTTPS only (Supabase Edge Functions can't rely on SMTP / IMAP).
//
// Secrets (app_secrets, per organisation, server side only):
//   google_client_id, google_client_secret   the owner's own Google Cloud OAuth client
//   gmail_refresh_token                      saved by "Connect Gmail" (scope gmail.modify)
// deno-lint-ignore-file no-explicit-any

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const LABEL = "PlinkMind";

/** The refresh token no longer works: the owner must press "Connect Gmail" again. */
export class GmailAuthError extends Error {}

// ───────────── encoding ─────────────
function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export const b64 = (s: string) => bytesToB64(new TextEncoder().encode(s));
export const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export function fromB64url(s: string): string {
  const std = String(s ?? "").replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
// long base64 bodies are wrapped at 76 characters, as mail servers expect
const wrap76 = (s: string) => s.replace(/(.{76})/g, "$1\r\n");

export type MimeInput = {
  from: string;
  fromName: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  inReplyTo?: string | null;
  references?: string | null;
  attachments?: { name: string; content: string; type?: string }[]; // content = base64
};

export function buildMime(o: MimeInput): string {
  const alt = `pm_${crypto.randomUUID().replace(/-/g, "")}`;
  const mixed = `pm_${crypto.randomUUID().replace(/-/g, "")}`;
  const files = (o.attachments ?? []).filter((a) => a?.name && a?.content);
  const name = String(o.fromName ?? "").replace(/["\r\n]/g, "").trim();
  const headers = [
    `From: ${name ? `"${encodeWord(name)}" ` : ""}<${o.from}>`,
    `To: <${o.to}>`,
    `Subject: ${encodeWord(String(o.subject ?? "").replace(/[\r\n]+/g, " "))}`,
    "MIME-Version: 1.0",
    ...(o.inReplyTo ? [`In-Reply-To: ${o.inReplyTo}`] : []),
    ...(o.references || o.inReplyTo ? [`References: ${o.references || o.inReplyTo}`] : []),
    files.length ? `Content-Type: multipart/mixed; boundary="${mixed}"` : `Content-Type: multipart/alternative; boundary="${alt}"`,
  ];
  const alternative = [
    `--${alt}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(o.text)),
    `--${alt}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(o.html)),
    `--${alt}--`,
  ];
  if (!files.length) return [...headers, "", ...alternative, ""].join("\r\n");
  const safeName = (n: string) => n.replace(/["\r\n]/g, "");
  return [
    ...headers,
    "",
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    "",
    ...alternative,
    ...files.flatMap((f) => [
      `--${mixed}`,
      `Content-Type: ${f.type ?? (/\.ics$/i.test(f.name) ? "text/calendar; method=REQUEST; charset=UTF-8" : "application/octet-stream")}; name="${safeName(f.name)}"`,
      `Content-Disposition: attachment; filename="${safeName(f.name)}"`,
      "Content-Transfer-Encoding: base64",
      "",
      wrap76(f.content.replace(/\s+/g, "")),
    ]),
    `--${mixed}--`,
    "",
  ].join("\r\n");
}

// ───────────── reading a message ─────────────
export function headerOf(payload: any, name: string): string {
  const h = (payload?.headers ?? []).find((x: any) => String(x?.name).toLowerCase() === name.toLowerCase());
  return String(h?.value ?? "");
}

export const plainAddress = (v: string) => (String(v ?? "").match(/<([^>]+)>/)?.[1] ?? String(v ?? "")).trim().toLowerCase();

function findPart(p: any, mime: string): any | null {
  if (!p) return null;
  if (p.mimeType === mime && p.body?.data) return p;
  for (const c of p.parts ?? []) {
    const f = findPart(c, mime);
    if (f) return f;
  }
  return null;
}

export function htmlToText(html: string): string {
  return String(html ?? "")
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The readable text of a Gmail message payload: text/plain, else the HTML without tags. */
export function messageText(payload: any): string {
  const plain = findPart(payload, "text/plain");
  if (plain) return fromB64url(plain.body.data).replace(/\r/g, "").trim();
  const html = findPart(payload, "text/html");
  return html ? htmlToText(fromB64url(html.body.data)) : "";
}

// ───────────── OAuth ─────────────
export function authUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: GMAIL_SCOPE,
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function exchangeCode(code: string, clientId: string, clientSecret: string, redirectUri: string): Promise<{ refresh_token: string; access_token: string }> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.refresh_token) throw new Error(`Google: ${data.error_description || data.error || res.status}${res.ok ? " (no refresh token: remove the app's access at myaccount.google.com/permissions and connect again)" : ""}`);
  return data;
}

// ───────────── the client ─────────────
export type SentMail = { id: string; threadId: string; messageIdHeader: string | null };
export type Gmail = {
  address: string;
  send(o: { to: string; subject: string; html: string; text: string; fromName: string; threadId?: string | null; inReplyTo?: string | null; attachments?: MimeInput["attachments"] }): Promise<SentMail>;
  profile(): Promise<{ emailAddress: string; historyId: string }>;
  history(startHistoryId: string): Promise<{ ids: string[]; historyId: string | null; expired?: boolean }>;
  recent(query: string): Promise<string[]>;
  getMessage(id: string): Promise<any>;
  markHandled(id: string): Promise<void>;
};

async function secret(db: any, name: string): Promise<string> {
  const { data } = await db.from("app_secrets").select("secret").eq("name", name).maybeSingle();
  return String(data?.secret ?? "").trim();
}

/** null when Gmail isn't connected for this organisation. */
export async function gmailClient(db: any, address = ""): Promise<Gmail | null> {
  const [clientId, clientSecret, refresh] = await Promise.all([
    secret(db, "google_client_id"), secret(db, "google_client_secret"), secret(db, "gmail_refresh_token"),
  ]);
  if (!clientId || !clientSecret || !refresh) return null;

  let token = "";
  let tokenUntil = 0;
  const accessToken = async () => {
    if (token && Date.now() < tokenUntil) return token;
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refresh, grant_type: "refresh_token" }),
    });
    const data = await res.json().catch(() => ({}));
    if (data?.error === "invalid_grant" || data?.error === "unauthorized_client") throw new GmailAuthError("Gmail access was removed or expired: press Connect Gmail again.");
    if (!res.ok || !data.access_token) throw new Error(`Google token: ${data.error_description || data.error || res.status}`);
    token = data.access_token;
    tokenUntil = Date.now() + (Number(data.expires_in ?? 3600) - 120) * 1000;
    return token;
  };

  const call = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", ...(init.headers ?? {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new GmailAuthError("Gmail access was refused: press Connect Gmail again.");
    if (!res.ok) {
      const err = new Error(`Gmail: ${data?.error?.message ?? res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return data;
  };

  let labelId: string | null = null;
  const ensureLabel = async () => {
    if (labelId) return labelId;
    const { labels } = await call("/labels");
    labelId = (labels ?? []).find((l: any) => l.name === LABEL)?.id ?? null;
    if (!labelId) labelId = (await call("/labels", { method: "POST", body: JSON.stringify({ name: LABEL, labelListVisibility: "labelShow", messageListVisibility: "show" }) })).id;
    return labelId!;
  };

  const me: Gmail = {
    address,
    async send(o) {
      const raw = buildMime({ from: me.address, fromName: o.fromName, to: o.to, subject: o.subject, html: o.html, text: o.text, inReplyTo: o.inReplyTo, references: o.inReplyTo, attachments: o.attachments });
      const sent = await call("/messages/send", { method: "POST", body: JSON.stringify({ raw: b64url(raw), ...(o.threadId ? { threadId: o.threadId } : {}) }) });
      // the Message-ID header lets the next email in the thread reply to this one
      let messageIdHeader: string | null = null;
      try {
        const m = await call(`/messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`);
        messageIdHeader = headerOf(m.payload, "Message-ID") || null;
      } catch { /* threading still works through threadId */ }
      try { await call(`/messages/${sent.id}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: [await ensureLabel()] }) }); } catch { /* label is a convenience */ }
      return { id: sent.id, threadId: sent.threadId, messageIdHeader };
    },
    async profile() {
      const p = await call("/profile");
      if (!me.address) me.address = String(p.emailAddress ?? "").toLowerCase();
      return { emailAddress: String(p.emailAddress ?? "").toLowerCase(), historyId: String(p.historyId ?? "") };
    },
    async history(startHistoryId) {
      const ids = new Set<string>();
      let pageToken = "";
      let historyId: string | null = null;
      for (let page = 0; page < 5; page++) {
        const q = new URLSearchParams({ startHistoryId, historyTypes: "messageAdded", ...(pageToken ? { pageToken } : {}) });
        let data: any;
        try {
          data = await call(`/history?${q}`);
        } catch (e) {
          if ((e as any).status === 404) return { ids: [], historyId: null, expired: true }; // too old: start again from now
          throw e;
        }
        for (const h of data.history ?? []) for (const m of h.messagesAdded ?? []) if (m?.message?.id) ids.add(m.message.id);
        historyId = data.historyId ?? historyId;
        pageToken = data.nextPageToken ?? "";
        if (!pageToken) break;
      }
      return { ids: [...ids], historyId };
    },
    async recent(query) {
      const data = await call(`/messages?${new URLSearchParams({ q: query, maxResults: "50" })}`);
      return (data.messages ?? []).map((m: any) => m.id);
    },
    getMessage: (id) => call(`/messages/${id}?format=full`),
    async markHandled(id) {
      try { await call(`/messages/${id}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: [await ensureLabel()] }) }); } catch { /* convenience only */ }
    },
  };
  return me;
}
