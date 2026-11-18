// GENERATED from supabase/functions/_shared/deadline.ts by npm run sync:shared. Do not edit here.
// One clock for a whole run, so a task finishes and reports before Supabase stops the worker.
//
// Supabase stops an Edge Function worker 150 s after it starts on the Free plan (400 s on paid plans),
// counting from when the worker started, not from when this request arrived. A worker can serve several
// requests, so a task may get a worker that has already used part of its time. Every long loop checks
// `left()` before starting the next batch; what doesn't fit is picked up by the next run.
//
// On a paid plan set the secret FUNCTION_WALL_SECONDS=400 to let runs do more per hour.
const BOOT = Date.now();                                   // module load = worker start
// deno-lint-ignore no-explicit-any
const env = (n: string) => { try { return (globalThis as any).Deno?.env?.get(n); } catch { return undefined; } };
const WALL_MS = (Number(env("FUNCTION_WALL_SECONDS")) || 150) * 1000;
const SAFETY_MS = 25000;                                    // time to save the results and report

export type Deadline = { left: () => number; enough: (ms: number) => boolean; end: number };

/** A deadline `budgetMs` from now, never past the worker's own end. */
export function deadline(budgetMs = Infinity): Deadline {
  const end = Math.min(Date.now() + budgetMs, BOOT + WALL_MS - SAFETY_MS);
  return { end, left: () => end - Date.now(), enough: (ms: number) => end - Date.now() >= ms };
}

/** How long a run may take in this worker, in ms (for reports). */
export const workerLeft = () => BOOT + WALL_MS - SAFETY_MS - Date.now();
