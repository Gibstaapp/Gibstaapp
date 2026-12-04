import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const B = JSON.parse(readFileSync(SP + 'beer-after14.json', 'utf8'));
const sd = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8;
const cand = B.venues.filter((v: any) => sd(v) && v.website && !v.openingHours && (v.kind === 'bar' || v.kind === 'brewery'));
const seen = new Set<string>(); const pick: any[] = [];
for (const v of cand.sort(() => 0.5 - Math.random())) { const h = new URL(v.website).hostname; if (seen.has(h)) continue; seen.add(h); pick.push(v); if (pick.length >= 60) break; }
let fetched = 0, printsHours = 0, parsed = 0; const gaps: string[] = [];
await Promise.all(pick.map(async (v) => {
  try {
    const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return; fetched++;
    const t = htmlToText(await r.text());
    const m = t.match(/.{0,30}\b(hours|open daily|open (mon|tue|wed|thu|fri|sat|sun))\b.{0,140}/i);
    const hasTimes = m && /\d{1,2}(:\d{2})?\s*(am|pm)/i.test(m[0]);
    if (!hasTimes) return; printsHours++;
    if (extractTextHours(t)) parsed++; else gaps.push(v.name.slice(0, 26) + ' :: ' + m![0].replace(/\s+/g, ' '));
  } catch { /* skip */ }
}));
console.log(`sample ${pick.length} SD bars/breweries with a site and no hours: ${fetched} reachable, ${printsHours} print hours with times, ${parsed} parsed, ${gaps.length} unparsed`);
for (const g of gaps) console.log(' ', g.slice(0, 200));
