import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { freemem, totalmem } from 'node:os';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crawlerSettings } from './settings.ts';

/**
 * One command for the overnight run:  npm run overnight [-- --hours 8]
 *
 *   - seeding (seed.ts): loads the map squares around each city in cities.json and marks them as wanted, at the pace the Worker allows,
 *   - crawling (loop.ts): reads the websites of the places in those squares, 300 at a time,
 *   - both write to server/data/logs/ (never committed), and a short summary is written at the end,
 *   - Windows is kept awake only while this runs (a normal system call, nothing in Settings is changed).
 * Ctrl+C stops everything cleanly. Needs the Worker address and crawler key (environment or server/data/crawl.json).
 */
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string, d: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const hours = Math.min(14, Math.max(0.1, Number(flag('hours', '8')) || 8));

const { worker, key, from } = crawlerSettings();
if (!/^https?:\/\//.test(worker) || !key) {
  console.error('No Worker address / crawler key found (environment, or reportsUrl and crawlerKey in server/data/crawl.json). Nothing started.');
  process.exit(2);
}

// The crawler opens a real browser: with little free memory, read fewer sites at once (4 normally, 2 when under 3 GB is free, 1 under 1.5 GB).
const freeMb = Math.round(freemem() / 1048576);
const concurrency = freeMb < 1500 ? 1 : freeMb < 3000 ? 2 : 4;
process.env.CRAWL_CONCURRENCY = String(concurrency);
if (freeMb < 3000) console.log(`Only ${freeMb} MB of ${Math.round(totalmem() / 1048576)} MB memory is free: reading ${concurrency} site${concurrency > 1 ? 's' : ''} at a time. Closing games, Discord or extra Chrome windows before you start makes it faster.`);

const logDir = resolve(here, '../../server/data/logs');
mkdirSync(logDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const files = { demand: resolve(logDir, `overnight-${stamp}-demand.log`), seed: resolve(logDir, `overnight-${stamp}-seed.log`), crawl: resolve(logDir, `overnight-${stamp}-crawl.log`), summary: resolve(logDir, `overnight-${stamp}-summary.txt`) };
const startedAt = Date.now();
const kids: ChildProcess[] = [];

function run(name: 'demand' | 'seed' | 'crawl', script: string, extra: string[]): ChildProcess {
  const out = createWriteStream(files[name], { flags: 'a' });
  const c = spawn(process.execPath, ['--import', 'tsx', resolve(here, script), ...extra], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  c.stdout!.pipe(out, { end: false }); c.stderr!.pipe(out, { end: false });
  c.on('exit', (code) => { out.write(`\n[${new Date().toISOString()}] ${name} exited (${code})\n`); out.end(); });
  kids.push(c);
  return c;
}

// Keep Windows awake while this runs: a child PowerShell holds the "system required" flag for as long as it lives.
function keepAwake(): ChildProcess | null {
  if (process.platform !== 'win32') return null;
  const code = "Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);' -Name W -Namespace K; [K.W]::SetThreadExecutionState([uint32]2147483649) | Out-Null; while ($true) { Start-Sleep -Seconds 30 }";
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { stdio: 'ignore' });
}
const awake = keepAwake();

console.log(`Overnight run for up to ${hours} hours (key from ${from}).`);
console.log(`  searched squares log: ${files.demand}`);
console.log(`  seeding log:  ${files.seed}`);
console.log(`  crawling log: ${files.crawl}`);
console.log('Leave this window open. Ctrl+C stops it.');
// The crawler starts at once. First the squares people searched (seed-demand.ts: a town a phone asked about matters more than a list of cities),
// then the cities of cities.json: one after the other, so OpenStreetMap is not asked by two seeders at once.
run('crawl', 'loop.ts', ['--limit', '300', '--pause-min', '3', '--round-min', '75']);
let seed: ChildProcess | null = null;
run('demand', 'seed-demand.ts', ['--limit', '60']).on('exit', () => {
  if (stopping) return;
  seed = run('seed', 'seed.ts', ['--max-hours', String(hours)]);
  seed.on('exit', () => { if (!stopping) console.log('Seeding finished; the crawler keeps reading until the time is up.'); });
  });

const last = (file: string, re: RegExp) => (existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => re.test(l)) : []);
function summary(): string {
  const seeded = last(files.seed, /squares marked for reading/);
  const accepted = last(files.crawl, /the Worker accepted/).map((l) => Number(/accepted (\d+)/.exec(l)?.[1] ?? 0));
  const withInfo = last(files.crawl, /now have a beer price or happy hour/).map((l) => Number(/^\s*(\d+) now have/.exec(l)?.[1] ?? 0));
  return [
    `Overnight run: ${new Date(startedAt).toLocaleString()} for ${((Date.now() - startedAt) / 3_600_000).toFixed(1)} h`,
    `Cities seeded: ${seeded.length}`, ...seeded.map((l) => `  ${l.trim()}`),
    `Crawl rounds: ${accepted.length}, places saved: ${accepted.reduce((a, b) => a + b, 0)}`,
    `Places that now have a beer price or happy hour (summed over rounds): ${withInfo.reduce((a, b) => a + b, 0)}`,
  ].join('\n');
}

/** Kill a process and everything it started (on Windows child.kill() leaves the browser behind). */
function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
}

let stopping = false;
function stop(reason: string) {
  if (stopping) return;
  stopping = true;
  console.log(`\nStopping (${reason}).`);
  for (const k of kids) killTree(k.pid);
  killTree(awake?.pid);
  setTimeout(() => { const text = summary(); writeFileSync(files.summary, text + '\n'); console.log('\n' + text + `\n\n(saved to ${files.summary})`); process.exit(0); }, 2000);
}
process.on('SIGINT', () => stop('Ctrl+C'));
process.on('SIGTERM', () => stop('terminated'));

setTimeout(() => stop('time is up'), hours * 3_600_000);
setInterval(() => console.log(`[${new Date().toLocaleTimeString()}] ${Math.round(freemem() / 1048576)} MB free; ${last(files.seed, /squares marked/).length} cities seeded, ${last(files.crawl, /the Worker accepted/).length} crawl rounds done`), 15 * 60_000);
