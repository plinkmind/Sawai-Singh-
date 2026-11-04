// Facebook Messenger, Instagram DMs and WhatsApp — Meta's official APIs.
// Reads incoming webhook events and sends the bot's replies back with buttons.
// deno-lint-ignore-file no-explicit-any

export type Channel = "facebook" | "instagram" | "whatsapp";
export type Incoming = { channel: Channel; externalId: string; text: string; mid: string; name?: string | null; phone?: string | null };
export type OutReply = { content: string; options?: string[] };

// ───────────── security: the request really comes from Meta ─────────────
export async function validSignature(raw: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice(7).toLowerCase();
  if (given.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

// ───────────── incoming events → simple messages ─────────────
export function parseWebhook(body: any): Incoming[] {
  const out: Incoming[] = [];
  const object = String(body?.object ?? "");
  for (const entry of body?.entry ?? []) {
    // Messenger ("page") and Instagram ("instagram")
    if (object === "page" || object === "instagram") {
      const channel: Channel = object === "page" ? "facebook" : "instagram";
      for (const ev of entry?.messaging ?? []) {
        const m = ev?.message;
        if (m?.is_echo || m?.is_deleted || ev?.read || ev?.delivery || ev?.reaction) continue; // our own messages / receipts
        const text = m?.quick_reply?.payload ?? m?.text ?? ev?.postback?.payload ?? ev?.postback?.title ?? "";
        const id = String(ev?.sender?.id ?? "");
        if (!id || !String(text).trim()) continue;
        out.push({ channel, externalId: id, text: String(text).slice(0, 2000), mid: String(m?.mid ?? ev?.postback?.mid ?? `${id}-${ev?.timestamp}`) });
      }
    }
    // WhatsApp
    if (object === "whatsapp_business_account") {
      for (const ch of entry?.changes ?? []) {
        const v = ch?.value ?? {};
        const names: Record<string, string> = {};
        for (const c of v.contacts ?? []) names[c?.wa_id] = c?.profile?.name;
        for (const m of v.messages ?? []) {
          const text = m?.text?.body ?? m?.interactive?.button_reply?.id ?? m?.interactive?.list_reply?.id ?? m?.button?.text ??
            (m?.type && m.type !== "text" ? `[${m.type}]` : "");
          const from = String(m?.from ?? "");
          if (!from || !String(text).trim()) continue;
          out.push({ channel: "whatsapp", externalId: from, text: String(text).slice(0, 2000), mid: String(m?.id ?? `${from}-${m?.timestamp}`), name: names[from] ?? null, phone: `+${from}` });
        }
      }
    }
  }
  return out;
}

// ───────────── replies → Meta message format ─────────────
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// Messenger and Instagram: text + up to 13 quick-reply buttons (title max 20 characters; the full text goes back to us)
export function metaPayloads(r: OutReply, channel: "facebook" | "instagram"): any[] {
  const max = channel === "instagram" ? 1000 : 2000;
  const parts = splitText(r.content, max);
  return parts.map((text, i) => {
    const last = i === parts.length - 1;
    const qr = last && r.options?.length
      ? r.options.slice(0, 13).map((o) => ({ content_type: "text", title: cut(o, 20), payload: o.slice(0, 1000) }))
      : undefined;
    return { text, ...(qr ? { quick_replies: qr } : {}) };
  });
}

// WhatsApp: up to 3 options → buttons, more → a list (max 10)
export function waPayloads(r: OutReply): any[] {
  const opts = (r.options ?? []).filter(Boolean);
  if (!opts.length) return splitText(r.content, 4000).map((body) => ({ type: "text", text: { body, preview_url: true } }));
  const out: any[] = [];
  let body = r.content;
  if (body.length > 1000) {
    out.push(...splitText(body, 4000).map((b) => ({ type: "text", text: { body: b, preview_url: true } })));
    body = "Choose an option:";
  }
  if (opts.length <= 3) {
    out.push({
      type: "interactive",
      interactive: { type: "button", body: { text: body }, action: { buttons: opts.map((o) => ({ type: "reply", reply: { id: o.slice(0, 256), title: cut(o, 20) } })) } },
    });
  } else {
    out.push({
      type: "interactive",
      interactive: {
        type: "list", body: { text: body },
        action: { button: "Choose", sections: [{ title: "Options", rows: opts.slice(0, 10).map((o) => ({ id: o.slice(0, 200), title: cut(o, 24), ...(o.length > 24 ? { description: cut(o, 72) } : {}) })) }] },
      },
    });
  }
  return out;
}

function splitText(t: string, max: number): string[] {
  const s = String(t ?? "").trim() || "…";
  if (new TextEncoder().encode(s).length <= max && s.length <= max) return [s];
  const out: string[] = [];
  let rest = s;
  const lim = Math.floor(max / 2); // keeps Hindi text (3 bytes per letter) under byte limits too
  while (rest.length > lim) {
    let at = rest.lastIndexOf("\n", lim);
    if (at < lim / 2) at = rest.lastIndexOf(" ", lim);
    if (at < lim / 2) at = lim;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

// ───────────── sending ─────────────
export async function sendMeta(o: { version: string; token: string; recipient: string; message: any }) {
  const res = await fetch(`https://graph.facebook.com/${o.version}/me/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${o.token}` },
    body: JSON.stringify({ recipient: { id: o.recipient }, messaging_type: "RESPONSE", message: o.message }),
  });
  if (!res.ok) throw new Error(friendlyMetaError(await res.json().catch(() => ({})), res.status));
}

export async function sendWhatsApp(o: { version: string; token: string; phoneId: string; to: string; payload: any }) {
  const res = await fetch(`https://graph.facebook.com/${o.version}/${o.phoneId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${o.token}` },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: o.to, ...o.payload }),
  });
  if (!res.ok) throw new Error(friendlyMetaError(await res.json().catch(() => ({})), res.status));
}

function friendlyMetaError(j: any, status: number): string {
  const e = j?.error ?? {};
  const msg = String(e.message ?? status);
  if (e.code === 190) return "The access token has expired or is wrong. Paste a new one in Bot knowledge → Channels.";
  if (e.code === 10 || e.error_subcode === 2018278 || /outside of allowed window|24 hour/i.test(msg)) {
    return "More than 24 hours have passed since this person's last message, so the app can't message them (Meta's rule). Wait for them to write again, or call them.";
  }
  if (e.code === 131047) return "More than 24 hours since their last WhatsApp message: WhatsApp only allows approved templates now. Call them instead.";
  if (e.code === 100 && /phone number/i.test(msg)) return "Check the WhatsApp Phone number ID in Bot knowledge → Channels.";
  return `Meta: ${msg}`;
}
