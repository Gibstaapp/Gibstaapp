// Put the focus cities first in the crawler's queues (hours-pass, unread, needs-browser all order by site_demand.requested_at).
//   npx tsx scripts/audit/prioritize.mts        order: Mammoth, San Diego, Seattle, LA, NYC (Mammoth ends up newest = first)
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crawlerSettings } from '../browser-crawl/settings.ts';

const here = dirname(fileURLToPath(import.meta.url));
const { worker, key } = crawlerSettings();
const AREAS: [string, number[]][] = [
  ['nyc', [40.6, 40.9, -74.05, -73.85]], ['la', [33.9, 34.2, -118.6, -118.15]], ['seattle', [47.45, 47.75, -122.45, -122.2]],
  ['sandiego', [32.55, 33.2, -117.4, -116.9]], ['mammoth', [37.55, 37.75, -119.1, -118.85]],
]; // oldest first: the last one marked is the first one served
const d1 = (sql: string) => { const out = execFileSync('npx', ['--yes', 'wrangler@4.170.0', 'd1', 'execute', 'gibstaapp-reports', '--remote', '--json', '--command', '"' + sql + '"'], { cwd: resolve(here, '../../worker'), shell: true, maxBuffer: 1 << 28 }).toString(); return JSON.parse(out.slice(out.indexOf('[')))[0].results as any[]; };
for (const [name, [a0, a1, b0, b1]] of AREAS) {
  const tiles = d1(`SELECT tile FROM places`).map((r) => r.tile as string).filter((t) => { const [a, b] = t.split('_').map(Number); return a >= Math.floor(a0 * 10) && a <= Math.floor(a1 * 10) && b >= Math.floor(b0 * 10) && b <= Math.floor(b1 * 10); });
  const res = await fetch(`${worker}/admin/demand`, { method: 'POST', headers: { 'X-Admin-Key': key, 'content-type': 'application/json' }, body: JSON.stringify({ tiles }) });
  console.log(name, tiles.length, 'squares marked', res.status);
  await new Promise((r) => setTimeout(r, 1500));
}
