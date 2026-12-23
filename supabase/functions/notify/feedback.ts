// Feedback from customer companies to the owner of PlinkMind Sales.
//   • any signed-in user presses "Feedback" in the top bar → send_feedback
//   • the owner gets it at once: an alert (bell) in their own dashboard and an email to their alert addresses
//   • the owner reads, marks and answers everything on Settings → Feedback (owner_feedback, owner_feedback_update)
//   • the answer shows to the company in the same Feedback window, with an alert in their dashboard
// Every function takes the service-role client: feedback crosses organisations on purpose.
// deno-lint-ignore-file no-explicit-any
import type { TeamUser } from "./security.ts";

export const FEEDBACK_KINDS: Record<string, string> = { idea: "Idea", problem: "Problem", praise: "Praise", question: "Question" };
export const FEEDBACK_STATUS = ["new", "seen", "planned", "done"];
const PER_DAY = 30; // per company: enough for real use, stops a stuck button or a script from flooding the owner

export type FeedbackInput = { kind: string; message: string; page: string | null; rating: number | null };

/** Checks what the user wrote; trims it to safe sizes. */
export function feedbackInput(b: any): FeedbackInput | { error: string } {
  const kind = String(b?.kind ?? "idea").toLowerCase();
  if (!FEEDBACK_KINDS[kind]) return { error: "Choose what kind of feedback this is." };
  const message = String(b?.message ?? "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
  if (message.length < 3) return { error: "Write a few words first." };
  const page = String(b?.page ?? "").trim().slice(0, 200);
  const r = Number(b?.rating);
  return { kind, message, page: /^\/[\w\-/?=&.%]*$/.test(page) ? page : null, rating: Number.isInteger(r) && r >= 1 && r <= 5 ? r : null };
}

/** The email the owner gets. Plain text, so it reads well on a phone. */
export function feedbackEmail(f: FeedbackInput, from: { company: string; name: string | null; email: string }) {
  const label = FEEDBACK_KINDS[f.kind] ?? "Feedback";
  return {
    subject: `${label} from ${from.company}: ${f.message.split("\n")[0].slice(0, 60)}`,
    text: [
      `${label} from ${from.company}`,
      `By: ${from.name ? `${from.name} <${from.email}>` : from.email}`,
      f.rating ? `Rating: ${"★".repeat(f.rating)}${"☆".repeat(5 - f.rating)} (${f.rating}/5)` : "",
      f.page ? `Page: ${f.page}` : "",
      "",
      f.message,
      "",
      "Answer it in PlinkMind Sales → Settings → Feedback, or reply to this email to write to them directly.",
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n"),
  };
}

async function ownerOrgId(raw: any): Promise<string | null> {
  const { data } = await raw.from("organizations").select("id").eq("is_default", true).maybeSingle();
  return data?.id ?? null;
}

/**
 * Saves the feedback, puts an alert in the owner's dashboard and emails the owner.
 * email(orgId, subject, text) sends as the owner's organisation; its failure never loses the feedback.
 */
export async function sendFeedback(
  raw: any, m: TeamUser, body: any,
  email: (orgId: string, subject: string, text: string, replyTo: string) => Promise<void>,
) {
  const f = feedbackInput(body);
  if ("error" in f) return f;
  const since = new Date(Date.now() - 86400000).toISOString();
  const { count } = await raw.from("feedback").select("id", { count: "exact", head: true }).eq("org_id", m.org_id).gte("created_at", since);
  if ((count ?? 0) >= PER_DAY) return { error: "You have sent a lot of feedback today. Please try again tomorrow, or email us directly." };

  const [{ data: org }, { data: me }] = await Promise.all([
    raw.from("organizations").select("name").eq("id", m.org_id).maybeSingle(),
    raw.from("team_members").select("name").eq("user_id", m.id).maybeSingle(),
  ]);
  const company = String(org?.name ?? "A company");
  const name = me?.name ? String(me.name) : null;
  const { data: saved, error } = await raw.from("feedback").insert({
    org_id: m.org_id, user_id: m.id, email: m.email, name, kind: f.kind, message: f.message, page: f.page, rating: f.rating,
  }).select("id, created_at").single();
  if (error) return { error: `Could not save the feedback: ${error.message}. Run 036_feedback_quality.sql.` };

  const owner = await ownerOrgId(raw);
  let emailed = false;
  if (owner) {
    const label = FEEDBACK_KINDS[f.kind];
    await raw.from("alerts").insert({
      org_id: owner, kind: "info", title: `${label} from ${company}`, body: f.message.slice(0, 500), link: "/settings/feedback",
    });
    const mail = feedbackEmail(f, { company, name, email: m.email });
    try {
      await email(owner, mail.subject, mail.text, m.email);
      emailed = true;
    } catch (e) {
      console.error("feedback email", (e as Error).message); // still in the owner's alerts and on Settings → Feedback
    }
  }
  return { ok: true, id: saved.id, emailed };
}

/** Every company's feedback, newest first, with the company name (owner only). */
export async function listFeedback(raw: any) {
  const [{ data: rows, error }, { data: orgs }] = await Promise.all([
    raw.from("feedback").select("*").order("created_at", { ascending: false }).limit(500),
    raw.from("organizations").select("id, name"),
  ]);
  if (error) return { error: `Could not read feedback: ${error.message}. Run 036_feedback_quality.sql.` };
  const names = Object.fromEntries((orgs ?? []).map((o: any) => [o.id, o.name]));
  return { feedback: (rows ?? []).map((r: any) => ({ ...r, company: names[r.org_id] ?? "Deleted company" })) };
}

/** The owner marks feedback (seen / planned / done) and may answer; the company sees the answer. */
export async function updateFeedback(raw: any, b: any) {
  const id = String(b?.id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Feedback not found." };
  const patch: Record<string, unknown> = {};
  if (b?.status !== undefined) {
    if (!FEEDBACK_STATUS.includes(String(b.status))) return { error: "Unknown status." };
    patch.status = String(b.status);
  }
  const reply = b?.reply === undefined ? undefined : String(b.reply ?? "").trim().slice(0, 4000);
  if (reply !== undefined) {
    patch.reply = reply || null;
    patch.replied_at = reply ? new Date().toISOString() : null;
    if (reply && !patch.status) patch.status = "seen";
  }
  if (!Object.keys(patch).length) return { error: "Nothing to change." };
  const { data, error } = await raw.from("feedback").update(patch).eq("id", id).select("*").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Feedback not found." };
  if (reply) {
    await raw.from("alerts").insert({
      org_id: data.org_id, kind: "info", title: "PlinkMind answered your feedback", body: reply.slice(0, 500), link: "/?feedback=1",
    });
  }
  return { feedback: data };
}
