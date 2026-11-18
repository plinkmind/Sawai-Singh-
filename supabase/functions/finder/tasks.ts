// GENERATED from supabase/functions/_shared/tasks.ts by npm run sync:shared. Do not edit here.
// Agent tasks, worker side.
//
// The orchestrator claims a task from the queue (agent_tasks) and posts
//   { action: "task", task_id }
// to the function that knows how to do it. That function answers at once and
// does the work in the background, inside the task's organisation. When it is
// done it reports the REAL outcome (finish_agent_task): success with what it
// did, or the error. A failed task is retried by the queue; a worker that dies
// without reporting is noticed by the orchestrator and retried as well.
// deno-lint-ignore-file no-explicit-any
import { isUuid, orgScratch, runAsOrg } from "./tenant.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

export type AgentTask = {
  id: string; org_id: string; agent: string; kind: string; payload: Record<string, any>;
  attempts: number; max_attempts: number; manual: boolean;
};
// summary: one plain sentence for the activity log (leave it out when nothing happened)
// leads_found: added to the agent's counter
// waiting: why the agent can't do its job yet (shown as "Waiting"), e.g. "Add your website"
export type TaskResult = { summary?: string | null; leads_found?: number; waiting?: string | null; [k: string]: unknown };
export type TaskHandler = (task: AgentTask) => Promise<TaskResult | void>;

type Box = { task: AgentTask | null; plain: any; stopAt: number; stop: boolean };

// Tasks this worker is doing right now. If Supabase shuts the worker down (time, CPU or memory limit),
// they are reported at once with the real reason and retried, instead of hanging for 10 minutes.
const live = new Map<string, any>();
const REASONS: Record<string, string> = {
  WallClockTime: "Supabase's time limit (150 s on the Free plan, 400 s on paid plans)",
  CPUTime: "Supabase's CPU limit (2 s of computing per request)",
  Memory: "Supabase's memory limit (256 MB)",
  EarlyDrop: "Supabase ending the worker early",
};
try {
  addEventListener("beforeunload", (ev: any) => {
    const reason = String(ev?.detail?.reason ?? "");
    for (const [id, plain] of live) {
      plain.rpc("finish_agent_task", {
        p_task: id, p_ok: false, p_result: null,
        p_error: `Stopped by ${REASONS[reason] ?? "Supabase (worker shut down)"} before finishing; it will run again`,
      }).then(() => {}, () => {});
    }
  });
} catch { /* not running on Supabase (tests) */ }
const box = () => orgScratch<Box>("agent-task", () => ({ task: null, plain: null, stopAt: 0, stop: false }));

// the agent task this request is working on (null for a normal request)
export const currentTask = (): AgentTask | null => box().task;

// "still alive, now reading <source>": shown live on the AI Agents page
export async function taskBeat(source?: string): Promise<void> {
  const b = box();
  if (!b.task || !b.plain) return;
  try { await b.plain.rpc("agent_heartbeat", { p_task: b.task.id, p_source: source ?? null }); } catch { /* never break the work */ }
}

// True when an admin pressed Pause or Stop while this task is running. Long
// loops (e.g. sending emails) check it between items and end early.
export async function stopRequested(): Promise<boolean> {
  const b = box();
  if (!b.task || !b.plain || b.task.manual) return false;
  if (Date.now() - b.stopAt < 10000) return b.stop;
  b.stopAt = Date.now();
  try {
    const [{ data: org }, { data: agent }] = await Promise.all([
      b.plain.from("organizations").select("agents_state").eq("id", b.task.org_id).maybeSingle(),
      b.plain.from("agents").select("paused").eq("org_id", b.task.org_id).eq("kind", b.task.agent).maybeSingle(),
    ]);
    b.stop = (org?.agents_state ?? "running") !== "running" || agent?.paused === true;
  } catch { /* keep the last answer */ }
  return b.stop;
}

function compact(result: TaskResult): TaskResult {
  try {
    if (JSON.stringify(result).length <= 8000) return result;
  } catch { /* not serialisable */ }
  return { summary: result.summary ?? null, leads_found: result.leads_found, waiting: result.waiting ?? null, note: "details left out (too large)" };
}

export async function runAgentTask(
  plain: any, body: any, handlers: Record<string, TaskHandler>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const id = body?.task_id;
  if (!isUuid(id)) return { status: 400, body: { error: "task_id is missing" } };
  const { data: t, error } = await plain.from("agent_tasks")
    .select("id, org_id, agent, kind, payload, attempts, max_attempts, manual, status").eq("id", id).maybeSingle();
  if (error) return { status: 500, body: { error: error.message } };
  if (!t) return { status: 404, body: { error: "task not found" } };
  // only a task the orchestrator has just claimed may run (so a repeated call can't run it twice)
  if (t.status !== "running") return { status: 409, body: { error: `task is ${t.status}, not running` } };

  const finish = async (ok: boolean, result: TaskResult | null, err: string | null) => {
    const { error: e } = await plain.rpc("finish_agent_task", { p_task: t.id, p_ok: ok, p_result: result, p_error: err });
    if (e) console.error(`[task ${t.id}] could not report the outcome:`, e.message);
  };

  const handler = handlers[t.kind];
  if (!handler) {
    await finish(false, null, `This function has no worker for "${t.kind}"`);
    return { status: 400, body: { error: "unknown task kind" } };
  }

  live.set(t.id, plain);
  const work = runAsOrg(t.org_id, async () => {
    const b = box();
    b.task = t as AgentTask;
    b.plain = plain;
    try {
      const result = (await handler(t as AgentTask)) ?? {};
      await finish(true, compact(result), null);
    } catch (e) {
      console.error(`[task ${t.kind} ${t.id}]`, e);
      await finish(false, null, (e instanceof Error ? e.message : String(e)).slice(0, 900));
    } finally {
      live.delete(t.id);
    }
  });

  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) {
    EdgeRuntime.waitUntil(work); // answer the orchestrator at once; the work continues
    return { status: 202, body: { accepted: true, task_id: t.id } };
  }
  await work;
  return { status: 200, body: { done: true, task_id: t.id } };
}
