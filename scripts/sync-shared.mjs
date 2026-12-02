// Copies the shared edge-function files from supabase/functions/_shared/ into
// every function that uses them, so each function folder stays self-contained
// (needed for the Supabase browser editor, which can't follow ../_shared imports).
//
//   npm run sync:shared         → write the copies
//   npm run check:shared        → fail if a copy was edited by hand / is out of date
//
// Always edit the file in _shared/, never the copies.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'functions');
const SHARED = {
  'ai.ts': ['chat', 'finder', 'autopilot', 'orchestrator'],
  'extras.ts': ['chat', 'autopilot'],
  'security.ts': ['chat', 'finder', 'notify', 'autopilot', 'orchestrator'],
  'tenant.ts': ['chat', 'finder', 'notify', 'autopilot', 'orchestrator'],
  'tasks.ts': ['finder', 'notify', 'autopilot', 'orchestrator'],
  'deadline.ts': ['finder', 'autopilot', 'orchestrator'],
  'email.ts': ['chat', 'notify', 'autopilot'],
  'gmail.ts': ['autopilot'],
  'emailTemplate.ts': ['autopilot'],
};
const header = (name) =>
  `// GENERATED from supabase/functions/_shared/${name} by npm run sync:shared. Do not edit here.\n`;

const check = process.argv.includes('--check');
let stale = [];
for (const [name, fns] of Object.entries(SHARED)) {
  const src = join(root, '_shared', name);
  if (!existsSync(src)) { console.error(`missing ${src}`); process.exit(1); }
  const body = header(name) + readFileSync(src, 'utf8');
  for (const fn of fns) {
    const dest = join(root, fn, name);
    const current = existsSync(dest) ? readFileSync(dest, 'utf8') : null;
    if (current === body) continue;
    if (check) stale.push(`${fn}/${name}`);
    else { writeFileSync(dest, body); console.log(`updated ${fn}/${name}`); }
  }
}
if (check && stale.length) {
  console.error(`Out of date (edit _shared/ then run "npm run sync:shared"):\n  ${stale.join('\n  ')}`);
  process.exit(1);
}
if (check) console.log('shared files in sync');
