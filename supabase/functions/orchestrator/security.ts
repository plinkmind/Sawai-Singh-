// GENERATED from supabase/functions/_shared/security.ts by npm run sync:shared. Do not edit here.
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

// ───────────── team members ─────────────
export type TeamUser = { id: string; email: string; role: "admin" | "rep"; org_id: string };

// The signed-in team member behind a request, with their organisation, or null.
// Turned-off members get null. If the membership can't be read for any reason the
// answer is null as well: when in doubt, nobody gets in.
// deno-lint-ignore no-explicit-any
export async function teamUser(db: any, req: Request): Promise<TeamUser | null> {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data } = await db.auth.getUser(token);
  const u = data?.user;
  if (!u) return null;
  const email = String(u.email ?? "team").toLowerCase();
  const { data: m, error } = await db.from("team_members").select("role, active, org_id").eq("user_id", u.id).maybeSingle();
  if (error) {
    console.error("[security] could not read team_members:", error.message);
    return null;
  }
  if (!m || !m.active || !m.org_id) return null;
  // a disabled company (Settings → Companies) gets nothing either
  const { data: org, error: e2 } = await db.from("organizations").select("disabled_at").eq("id", m.org_id).maybeSingle();
  if (!e2 && org?.disabled_at) return null;
  return { id: u.id, email, role: m.role === "admin" ? "admin" : "rep", org_id: m.org_id };
}

export const ADMIN_ONLY = "Only an admin can change this. Ask an admin on the Team page.";
