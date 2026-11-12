// GENERATED from supabase/functions/_shared/security.ts by `npm run sync:shared`. Do not edit here.
// Security helpers shared by every edge function: CORS, secret checks,
// webhook keys and the caller's IP address.

// ───────────── CORS ─────────────
// Secret ALLOWED_ORIGINS = comma-separated list, e.g.
//   https://sales.plinkmind.world,https://plinkmind.world,http://localhost:5173
// When it isn't set, every origin is allowed (the old behaviour), so nothing breaks.
export function allowedOrigins(raw = Deno.env.get("ALLOWED_ORIGINS") ?? ""): string[] {
  return raw.split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
}

export function corsOrigin(origin: string | null, allowed: string[]): string {
  if (!allowed.length) return "*";
  if (origin && allowed.includes(origin.replace(/\/+$/, ""))) return origin;
  return allowed[0];
}

// Wraps a Deno.serve handler so every response gets the right Allow-Origin.
export function withCors(handler: (req: Request) => Promise<Response> | Response) {
  const allowed = allowedOrigins();
  return async (req: Request): Promise<Response> => {
    const res = await handler(req);
    if (!allowed.length) return res;
    const headers = new Headers(res.headers);
    headers.set("Access-Control-Allow-Origin", corsOrigin(req.headers.get("origin"), allowed));
    headers.append("Vary", "Origin");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}

// ───────────── secrets ─────────────
// Constant-time comparison, so the secret can't be guessed from response timing.
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function isCronRequest(req: Request, secret: string): boolean {
  return !!secret && safeEqual(req.headers.get("x-cron-secret"), secret);
}

// Webhook addresses given to Brevo carry a key derived from CRON_SECRET instead
// of the secret itself, so the real secret never shows up in webhook logs.
export async function webhookKey(secret: string, purpose = "webhook"): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`plinkmind:${purpose}`)));
  return Array.from(sig.slice(0, 20), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Accepts the derived key. Webhooks connected before this update used the raw
// secret; those still work (with a warning in the logs) until you press
// "Connect replies" / "Reconnect" in Bot knowledge → Autopilot.
export async function validWebhookKey(given: string | null, secret: string, purpose = "webhook"): Promise<boolean> {
  if (!secret || !given) return false;
  if (safeEqual(given, await webhookKey(secret, purpose))) return true;
  if (safeEqual(given, secret)) {
    console.warn(`[security] ${purpose} webhook still uses the old key — press Connect replies / Reconnect in Bot knowledge → Autopilot.`);
    return true;
  }
  return false;
}

// ───────────── caller ─────────────
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim().slice(0, 64);
  return (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ?? "unknown").trim().slice(0, 64);
}
