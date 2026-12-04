import { readFileSync } from 'node:fs';
import { readSite } from './src/beer/site-fetch.ts';
import { htmlToText } from './src/beer/extract.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const B = JSON.parse(readFileSync(SP + 'beer-after14.json', 'utf8'));
const sd = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8;
const cand = B.venues.filter((v: any) => sd(v) && v.website && !v.openingHours && (v.kind === 'bar' || v.kind === 'brewery'));
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32; // fixed seed: rerunnable
const seen = new Set<string>(); const pick: any[] = [];
for (const v of [...cand].sort(() => rnd() - 0.5)) { const h = new URL(v.website).hostname; if (seen.has(h)) continue; seen.add(h); pick.push(v); if (pick.length >= 60) break; }
const status: Record<string, number> = {}; let withHours = 0, homePrintsTimes = 0, homeParsed = 0; const gaps: string[] = [];
const queue = [...pick];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let v = queue.shift(); v; v = queue.shift()) {
    const r: any = await readSite(v, fetch as any).catch(() => ({ status: 'error' }));
    status[r.status] = (status[r.status] ?? 0) + 1;
    if (r.openingHours) withHours++;
    if (r.status !== 'ok') continue;
    try {
      const res = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(15000) });
      const t = htmlToText(await res.text());
      let times: string | null = null;
      for (const m of t.matchAll(/.{0,30}\b(hours|open daily|open (?:mon|tue|wed|thu|fri|sat|sun))\b.{0,140}/gi)) if (/\d{1,2}(:\d{2})?\s*(am|pm)/i.test(m[0])) { times = m[0].replace(/\s+/g, ' '); break; }
      if (times) { homePrintsTimes++; if (extractTextHours(t)) homeParsed++; else gaps.push(v.name.slice(0, 24) + ' :: ' + times.slice(0, 150)); }
    } catch { /* skip */ }
  }
}));
console.log('places', pick.length, 'readSite statuses', JSON.stringify(status), '| readSite found hours:', withHours, '| ok pages whose HOME prints times near an hours word:', homePrintsTimes, 'parsed', homeParsed, 'unparsed', gaps.length);
for (const g of gaps) console.log(' ', g);
