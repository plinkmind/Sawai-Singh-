// GENERATED from supabase/functions/_shared/tenant.ts by npm run sync:shared. Do not edit here.
// Organisations (tenants) for the edge functions.
//
// Edge functions use the service key, which skips the database's row level
// security. So the functions themselves must keep organisations apart. This file
// does that in ONE place instead of in every query:
//
//   const db = tenantClient(createClient(url, serviceKey));
//   await runAsOrg(orgId, async () => {
//     await db.from("leads").select("*");        // only this organisation's leads
//     await db.from("leads").insert({ name });   // saved for this organisation
//   });
//
// Inside runAsOrg every read, update and delete of an organisation table is
// limited to that organisation, and every insert is stamped with it. OUTSIDE
// runAsOrg, touching an organisation table throws: a forgotten organisation is an
// error, never a leak. (db.unscoped is the plain client, for the few lookups that
// must find WHICH organisation something belongs to, e.g. a webhook.)
// deno-lint-ignore-file no-explicit-any
import { AsyncLocalStorage } from "node:async_hooks";

// every table that has an org_id column
export const TENANT_TABLES = new Set([
  "offerings", "events", "faqs", "bot_settings", "leads", "conversations", "messages",
  "prospects", "outreach_log", "page_views", "weekly_reviews",
  "opportunity_sources", "opportunities", "email_log", "do_not_contact", "calls", "alerts",
  "seen_items", "source_secrets", "app_secrets", "prospect_searches",
  "agents", "agent_tasks", "agent_runs", "agent_activity", "agent_reports",
  "websites", "website_pages", "business_profiles", "ideal_customer_profiles",
  "owner_questions", "lead_events",
]);
// tables shared by all organisations (queried as they are)
export const GLOBAL_TABLES = new Set(["organizations", "team_members", "org_invites", "rate_hits", "feedback", "org_plans", "ai_usage"]); // feedback: every company → the owner (each row names its org_id)
// database functions that take the organisation as p_org
export const ORG_RPCS = new Set(["source_scoreboard"]);

type Store = { orgId: string; scratch: Map<string, unknown> };
const als = new AsyncLocalStorage<Store>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export function runAsOrg<T>(orgId: string, fn: () => Promise<T> | T): Promise<T> {
  if (!isUuid(orgId)) return Promise.reject(new Error("runAsOrg: not an organisation id"));
  return Promise.resolve(als.run({ orgId, scratch: new Map() }, fn));
}

export function currentOrgId(): string | null {
  return als.getStore()?.orgId ?? null;
}

export function requireOrgId(): string {
  const id = currentOrgId();
  if (!id) throw new Error("No organisation in context (this is a bug: an organisation table was used outside runAsOrg).");
  return id;
}

// A value that lives for one runAsOrg call (e.g. a per-run budget), never shared between organisations.
export function orgScratch<T>(key: string, init: () => T): T {
  const s = als.getStore();
  if (!s) return init();
  if (!s.scratch.has(key)) s.scratch.set(key, init());
  return s.scratch.get(key) as T;
}

function stamp(values: any, org: string): any {
  if (Array.isArray(values)) return values.map((r) => ({ ...r, org_id: org }));
  return { ...values, org_id: org };
}

function withoutOrg(values: any): any {
  if (!values || typeof values !== "object" || Array.isArray(values)) return values;
  const { org_id: _drop, ...rest } = values;
  return rest;
}

function scopedTable(qb: any, org: string) {
  return {
    select: (...a: any[]) => qb.select(...a).eq("org_id", org),
    insert: (values: any, opts?: any) => qb.insert(stamp(values, org), opts),
    upsert: (values: any, opts: any = {}) => {
      const oc = typeof opts?.onConflict === "string" ? opts.onConflict : "";
      const fixed = oc && !/(^|,)\s*org_id\s*(,|$)/.test(oc) ? { ...opts, onConflict: `org_id,${oc}` } : opts;
      return qb.upsert(stamp(values, org), fixed);
    },
    // a row can never be moved to another organisation
    update: (values: any, opts?: any) => qb.update(withoutOrg(values), opts).eq("org_id", org),
    delete: (opts?: any) => qb.delete(opts).eq("org_id", org),
  };
}

export function tenantClient<T extends object>(raw: T): T & { unscoped: T } {
  return new Proxy(raw as any, {
    get(target, prop) {
      if (prop === "unscoped") return target;
      if (prop === "from") {
        return (table: string) => {
          if (GLOBAL_TABLES.has(table)) return target.from(table);
          if (!TENANT_TABLES.has(table)) throw new Error(`Table "${table}" is not listed in tenant.ts (TENANT_TABLES or GLOBAL_TABLES).`);
          return scopedTable(target.from(table), requireOrgId());
        };
      }
      if (prop === "rpc") {
        return (fn: string, args: any = {}, opts?: any) =>
          ORG_RPCS.has(fn) ? target.rpc(fn, { ...args, p_org: requireOrgId() }, opts) : target.rpc(fn, args, opts);
      }
      const v = target[prop];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

// ───────────── finding organisations ─────────────
// Disabled companies (Settings → Companies) are left out: their bot and searches stop.
export async function allOrgIds(raw: any): Promise<string[]> {
  let { data, error } = await raw.from("organizations").select("id").is("disabled_at", null).order("created_at");
  if (error && /disabled_at/.test(error.message ?? "")) ({ data, error } = await raw.from("organizations").select("id").order("created_at")); // before 032
  if (error) throw new Error(`Could not list organisations: ${error.message}. Run 022_organizations.sql.`);
  return (data ?? []).map((o: any) => o.id);
}

// The organisation that existed before organisations did. Widgets and webhooks
// connected back then have no key in their address and belong to it.
export async function defaultOrgId(raw: any): Promise<string | null> {
  const { data } = await raw.from("organizations").select("id").eq("is_default", true).maybeSingle();
  return data?.id ?? null;
}

export async function orgIdByPublicKey(raw: any, key: unknown): Promise<string | null> {
  if (typeof key !== "string" || !/^[a-f0-9]{16,64}$/i.test(key)) return null;
  const { data } = await raw.from("organizations").select("id, disabled_at").eq("public_key", key.toLowerCase()).maybeSingle();
  return data && !data.disabled_at ? data.id : null; // a disabled company's website chat stops answering
}

// Runs fn once per organisation, one after the other. One organisation's error
// never stops the others. Used by schedule calls that don't name an organisation.
export async function forEachOrg<T>(raw: any, fn: (orgId: string) => Promise<T>): Promise<{ org_id: string; result?: T; error?: string }[]> {
  const out: { org_id: string; result?: T; error?: string }[] = [];
  for (const id of await allOrgIds(raw)) {
    try {
      out.push({ org_id: id, result: await runAsOrg(id, () => fn(id)) });
    } catch (e) {
      console.error(`[org ${id}]`, e);
      out.push({ org_id: id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

// For schedule calls: the organisation named in the body, or every organisation.
// With one organisation the answer keeps its old shape (the single result).
export async function runForOrgs<T>(raw: any, bodyOrg: unknown, fn: () => Promise<T>): Promise<unknown> {
  if (bodyOrg !== undefined && bodyOrg !== null && bodyOrg !== "") {
    if (!isUuid(bodyOrg)) throw new Error("org_id is not valid");
    return await runAsOrg(bodyOrg, fn);
  }
  const all = await forEachOrg(raw, () => fn());
  if (all.length === 1) {
    if (all[0].error) throw new Error(all[0].error);
    return all[0].result;
  }
  return { organisations: all };
}
