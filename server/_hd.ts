import { readFileSync, writeFileSync } from 'node:fs';
import { readSite } from './src/beer/site-fetch.ts';
import { htmlToText } from './src/beer/extract.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const sd = d.venues.filter((x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8 && x.website && !x.openingHours);
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const sample = sd.map((v: any) => [rnd(), v]).sort((a: any, b: any) => a[0] - b[0]).slice(0, Number(process.argv[2] ?? 60)).map((x: any) => x[1]);
const HOURSISH = /(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s*[:\-–,]?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)/i;
const rows: any[] = [];
let i = 0;
async function worker() {
  while (i < sample.length) {
    const v = sample[i++];
    const r = await readSite(v, (u, init) => fetch(u, init), { pageMs: 8000 }).catch((e) => ({ status: 'error', openingHours: undefined, needsBrowser: false, pagesRead: 0, prices: [], err: String(e).slice(0, 60) } as any));
    rows.push({ name: v.name, kind: v.kind, site: v.website, src: v.websiteSource ?? 'osm', status: r.status, hours: r.openingHours ?? null, needsBrowser: r.needsBrowser, pages: r.pagesRead, prices: r.prices.length });
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
const by: Record<string, number> = {};
for (const r of rows) { const k = r.status + (r.status === 'ok' ? (r.hours ? '+hours' : r.needsBrowser ? '+needsBrowser' : '+nohours') : ''); by[k] = (by[k] ?? 0) + 1; }
console.log(JSON.stringify(by));
writeFileSync(S + 'hd-rows.json', JSON.stringify(rows, null, 1));
for (const r of rows.filter((x) => x.status === 'ok' && !x.hours)) console.log(r.kind.padEnd(10), r.name.slice(0, 30).padEnd(30), r.pages, r.needsBrowser ? 'JS/PDF' : '', r.site.slice(0, 55));
