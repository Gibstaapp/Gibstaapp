import { readFileSync, writeFileSync } from 'node:fs';
import { crawlVenueSites } from './src/beer/websites.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const rows = JSON.parse(readFileSync(S + 'hd-rows.json', 'utf8'));
const key = new Set(rows.map((r: any) => r.name + '|' + r.site));
const first = d.venues.filter((v: any) => key.has(v.name + '|' + v.website));
let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const stores = d.venues.filter((x: any) => x.kind === 'store' && x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8 && x.website && !x.openingHours)
  .map((v: any) => [rnd(), v]).sort((a: any, b: any) => a[0] - b[0]).slice(0, 40).map((x: any) => x[1]);
const run = async (label: string, venues: any[]) => {
  const r = await crawlVenueSites(venues, () => {}, 4, 'USD', { pdfs: false, ocrPages: 0, renderPages: 0 });
  const got = Object.keys(r.hours);
  console.log(label, '| places', venues.length, '| hours found', got.length, '| closedIds', r.closedIds.length);
  for (const id of got.slice(0, 40)) { const v = venues.find((x) => x.id === id); console.log('   ', v.kind.padEnd(8), v.name.slice(0, 32).padEnd(32), r.hours[id].slice(0, 70)); }
  return r.hours;
};
const a = await run('SAMPLE (60 no-hours places)', first);
const b = await run('STORES (40 no-hours stores)', stores);
writeFileSync(S + 'hd11.json', JSON.stringify({ a, b }, null, 1));
