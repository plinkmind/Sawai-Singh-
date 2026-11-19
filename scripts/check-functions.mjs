// Type-checks the five Edge Functions with Deno, the way Supabase reads them.
// Needs Deno (https://deno.com). Runs from a clean copy so Deno ignores this folder's package.json.
//   npm run check:functions          (DENO=/path/to/deno to use a specific binary)
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DENO = process.env.DENO || 'deno';
const FUNCTIONS = ['chat', 'finder', 'notify', 'autopilot', 'orchestrator'];
const tmp = mkdtempSync(join(tmpdir(), 'pm-fn-'));
let failed = 0;
try {
  cpSync(join(ROOT, 'supabase/functions'), join(tmp, 'functions'), { recursive: true });
  for (const f of FUNCTIONS) {
    try {
      execFileSync(DENO, ['check', '--quiet', join('functions', f, 'index.ts')], { cwd: tmp, stdio: 'inherit', env: { ...process.env, NO_COLOR: '1' } });
      console.log(`ok    ${f}`);
    } catch {
      console.log(`FAIL  ${f}`);
      failed++;
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
