import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Keep the crawler going while this computer is on: run.ts, a pause, run.ts again... Stop it with Ctrl+C. Nothing is left
 * half done (the Worker claims each place for 45 minutes, so a stopped run's places are simply picked up again later).
 * A round that takes longer than --round-min (default 75) is stopped, browser and all, and the loop goes on with the next one.
 *
 *   npx tsx scripts/browser-crawl/loop.ts [--limit 100] [--pause-min 10] [--round-min 75]
 */
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string, d: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const limit = flag('limit', '100'), pauseMin = Math.max(1, Number(flag('pause-min', '10')) || 10), roundMin = Math.max(5, Number(flag('round-min', '75')) || 75);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Kill a process and everything it started (on Windows child.kill() leaves the browser behind). */
function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
}

let current: number | undefined;
const stop = () => { killTree(current); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);

for (let round = 1; ; round++) {
  console.log(`\n=== crawl round ${round} (${new Date().toLocaleTimeString()}) ===`);
  const status = await new Promise<number | null>((done) => {
    const c = spawn(process.execPath, ['--import', 'tsx', resolve(here, 'run.ts'), '--limit', limit], { stdio: 'inherit', env: process.env, detached: process.platform !== 'win32' });
    current = c.pid;
    const timer = setTimeout(() => { console.log(`round ${round} took over ${roundMin} minutes: stopping it (its places are picked up again later)`); killTree(c.pid); }, roundMin * 60_000);
    c.on('exit', (code) => { clearTimeout(timer); done(code); });
  });
  current = undefined;
  if (status === 2) { console.error('run.ts could not start (no Worker address / crawler key?): stopping.'); process.exit(2); }
  // A round that read places goes straight on to the next one (there is probably more); only an empty round (exit 3) or a crash waits.
  const idle = status !== 0;
  console.log(idle ? `pausing ${pauseMin} min` : 'more places may be waiting: next round in 15 s');
  await sleep(idle ? pauseMin * 60_000 : 15_000);
}
