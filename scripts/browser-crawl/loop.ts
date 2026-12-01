import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Keep the crawler going while this computer is on: run.ts, a pause, run.ts again... Stop it with Ctrl+C. Nothing is left
 * half done (the Worker claims each place for 45 minutes, so a stopped run's places are simply picked up again later).
 *
 *   ADMIN_KEY=... REPORTS_URL=https://<the worker> npx tsx scripts/browser-crawl/loop.ts [--limit 100] [--pause-min 10]
 */
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string, d: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const limit = flag('limit', '100'), pauseMin = Math.max(1, Number(flag('pause-min', '10')) || 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (let round = 1; ; round++) {
  console.log(`\n=== crawl round ${round} (${new Date().toLocaleTimeString()}) ===`);
  const r = spawnSync(process.execPath, ['--import', 'tsx', resolve(here, 'run.ts'), '--limit', limit], { stdio: 'inherit', env: process.env });
  if (r.status === 2) { console.error('run.ts could not start (is ADMIN_KEY / REPORTS_URL set?): stopping.'); process.exit(2); }
  console.log(`pausing ${pauseMin} min`);
  await sleep(pauseMin * 60_000);
}
