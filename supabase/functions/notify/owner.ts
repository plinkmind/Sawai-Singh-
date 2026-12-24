// Settings → Companies: the owner of the app (an admin of the original organisation) creates,
// lists, disables and re-enables customer companies, and resets their admin's password.
// Every function takes the service-role client: it works across organisations on purpose.
// deno-lint-ignore-file no-explicit-any
import type { TeamUser } from "./security.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BAN_FOREVER = "876000h"; // 100 years: Supabase's way of switching a login off

export const OWNER_ONLY = "Only the owner of PlinkMind Sales can manage companies.";

/** Owner = an active admin of the original organisation, which is not disabled. */
export async function isOwner(raw: any, m: TeamUser): Promise<boolean> {
  if (m.role !== "admin") return false;
  const { data } = await raw.from("organizations").select("is_default, disabled_at").eq("id", m.org_id).maybeSingle();
  return data?.is_default === true && !data?.disabled_at;
}

export function passwordProblem(p: string): string | null {
  if (p.length < 10) return "The password needs at least 10 characters.";
  if (p.length > 72) return "The password can have at most 72 characters.";
  if (!/[a-z]/i.test(p) || !/\d/.test(p)) return "Use letters and at least one number in the password.";
  return null;
}

export function companyInput(b: any): { company: string; name: string; email: string; password: string } | { error: string } {
  const company = String(b?.company ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const name = String(b?.name ?? "").trim().slice(0, 80);
  const email = String(b?.email ?? "").trim().toLowerCase();
  const password = String(b?.password ?? "");
  if (company.length < 2) return { error: "Write the company name." };
  if (!EMAIL_RE.test(email)) return { error: "Enter the admin's email address." };
  const bad = passwordProblem(password);
  if (bad) return { error: bad };
  return { company, name, email, password };
}

/** The shared-AI choices from the form: use my AI (default yes), and how many requests a day. */
export function planInput(b: any): { shared_ai: boolean; ai_daily_limit: number } | { error: string } {
  const limit = b?.ai_daily_limit === undefined || b?.ai_daily_limit === "" ? 300 : Number(b.ai_daily_limit);
  if (!Number.isInteger(limit) || limit < 0 || limit > 100000) return { error: "The daily AI limit must be a whole number from 0 to 100000." };
  return { shared_ai: b?.shared_ai !== false, ai_daily_limit: limit };
}

export async function setCompanyPlan(raw: any, b: any) {
  const p = planInput(b);
  if ("error" in p) return p;
  const { data: org } = await raw.from("organizations").select("id, is_default").eq("id", b?.org_id).maybeSingle();
  if (!org) return { error: "Company not found." };
  if (org.is_default) return { error: "Your own company uses your AI directly, without a limit." };
  const { error } = await raw.from("org_plans").upsert({ org_id: org.id, ...p }, { onConflict: "org_id" });
  if (error) return { error: `${error.message}. Run 037_shared_ai.sql.` };
  return { ok: true, ...p };
}

export async function listCompanies(raw: any) {
  const [{ data: orgs, error }, { data: members }] = await Promise.all([
    raw.from("organizations").select("id, name, is_default, created_at, disabled_at, disabled_reason, agents_state").order("created_at"),
    raw.from("team_members").select("user_id, org_id, email, name, role, active"),
  ]);
  if (error) return { error: `Could not read companies: ${error.message}. Run 032_companies.sql.` };

  // last sign-in comes from the logins themselves
  const lastSignIn: Record<string, string | null> = {};
  for (let page = 1; page <= 10; page++) {
    const { data } = await raw.auth.admin.listUsers({ page, perPage: 1000 });
    const users = data?.users ?? [];
    for (const u of users) lastSignIn[u.id] = u.last_sign_in_at ?? null;
    if (users.length < 1000) break;
  }

  const companies = [];
  for (const o of orgs ?? []) {
    const team = (members ?? []).filter((m: any) => m.org_id === o.id);
    const admin = team.find((m: any) => m.role === "admin" && m.active) ?? team.find((m: any) => m.role === "admin") ?? null;
    const [leads, opps] = await Promise.all([
      raw.from("leads").select("id", { count: "exact", head: true }).eq("org_id", o.id),
      raw.from("opportunities").select("id", { count: "exact", head: true }).eq("org_id", o.id),
    ]);
    const { data: setup } = await raw.rpc("org_setup", { p_org: o.id });
    const { data: plan } = await raw.from("org_plans").select("shared_ai").eq("org_id", o.id).maybeSingle();
    const signIns = team.map((m: any) => lastSignIn[m.user_id]).filter(Boolean).sort();
    companies.push({
      id: o.id, name: o.name, is_owner: !!o.is_default, created_at: o.created_at, disabled_at: o.disabled_at, disabled_reason: o.disabled_reason,
      agents_state: o.agents_state, admin_email: admin?.email ?? null, admin_name: admin?.name ?? null, team: team.length,
      last_sign_in: signIns.at(-1) ?? null, leads: leads.count ?? 0, opportunities: opps.count ?? 0,
      setup: setup ?? null, shared_ai: plan?.shared_ai ?? false,
    });
  }
  return { companies };
}

export async function createCompany(raw: any, b: any) {
  const v = companyInput(b);
  if ("error" in v) return v;
  const p = planInput(b);
  if ("error" in p) return p;
  const { data: taken } = await raw.from("team_members").select("org_id").eq("email", v.email).maybeSingle();
  if (taken) return { error: "That email already has a login. Use another email for this company's admin." };

  const { data, error } = await raw.auth.admin.createUser({
    email: v.email, password: v.password, email_confirm: true,
    user_metadata: { company: v.company, name: v.name || null },
    app_metadata: { plinkmind_company: true }, // only the service key can set this; the database gives such a login its own company
  });
  if (error) return { error: /already|registered|exists/i.test(error.message) ? "That email already has a login." : error.message };
  const uid = data?.user?.id;
  // Supabase saves app_metadata just after the login, so the company is set up here, explicitly
  const { data: org, error: e2 } = await raw.rpc("setup_company", { p_user: uid, p_email: v.email, p_company: v.company, p_name: v.name || null });
  if (e2 || !org) {
    await raw.auth.admin.deleteUser(uid).catch(() => {});
    return { error: `The company could not be set up (${e2?.message ?? "no organisation"}). Run 033_company_setup.sql in the SQL Editor, then try again.` };
  }
  const m = { org_id: org as string };
  const { error: e3 } = await raw.from("org_plans").update(p).eq("org_id", m.org_id);
  return {
    ok: true, org_id: m.org_id, email: v.email, company: v.company,
    ...(e3 ? { warning: `The company is ready, but the AI choice was not saved: ${e3.message}. Run 037_shared_ai.sql.` } : {}),
  };
}

export async function setCompanyActive(raw: any, b: any) {
  const active = b?.active === true;
  const { data: org } = await raw.from("organizations").select("id, is_default, name").eq("id", b?.org_id).maybeSingle();
  if (!org) return { error: "Company not found." };
  if (org.is_default) return { error: "Your own company can't be disabled." };

  const patch: any = active
    ? { disabled_at: null, disabled_reason: null }
    : { disabled_at: new Date().toISOString(), disabled_reason: String(b?.reason ?? "").trim().slice(0, 200) || null, agents_state: "stopped" };
  const { error } = await raw.from("organizations").update(patch).eq("id", org.id);
  if (error) return { error: error.message };

  // sign-in on/off for every login of that company (data access is already cut by the database)
  const { data: team } = await raw.from("team_members").select("user_id").eq("org_id", org.id);
  const failed: string[] = [];
  for (const m of team ?? []) {
    const { error: e } = await raw.auth.admin.updateUserById(m.user_id, { ban_duration: active ? "none" : BAN_FOREVER });
    if (e) failed.push(e.message);
  }
  return { ok: true, active, company: org.name, ...(failed.length ? { warning: `Some logins could not be ${active ? "unblocked" : "blocked"}: ${failed[0]}` } : {}) };
}

export async function resetCompanyPassword(raw: any, b: any) {
  const password = String(b?.password ?? "");
  const bad = passwordProblem(password);
  if (bad) return { error: bad };
  const { data: org } = await raw.from("organizations").select("id, is_default").eq("id", b?.org_id).maybeSingle();
  if (!org) return { error: "Company not found." };
  if (org.is_default) return { error: "Change your own password with Change my password." };
  const { data: admins } = await raw.from("team_members").select("user_id, email").eq("org_id", org.id).eq("role", "admin").order("created_at");
  const admin = (admins ?? [])[0];
  if (!admin) return { error: "This company has no admin login." };
  const { error } = await raw.auth.admin.updateUserById(admin.user_id, { password });
  if (error) return { error: error.message };
  return { ok: true, email: admin.email };
}
