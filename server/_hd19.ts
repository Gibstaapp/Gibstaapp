import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { anyTraceOfVenue, looksLikeVenue } from './src/beer/hints.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const A = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after.json', 'utf8'));
const inSD = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8;
const ids = new Set(B.venues.map((x: any) => x.id));
const gone = A.venues.filter(inSD).filter((x: any) => !ids.has(x.id));
let kept = 0, still = 0;
for (const v of gone) {
  let txt = '';
  try { const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(10000) }); txt = htmlToText(await r.text()); } catch { /* unreachable: kept anyway */ }
  const trace = anyTraceOfVenue(v.name, txt, v.website);
  trace ? kept++ : still++;
  console.log(trace ? 'KEEP  ' : 'DROP  ', v.name.slice(0, 36).padEnd(36), v.website.slice(0, 44));
}
console.log({ gone: gone.length, nowKept: kept, stillDropped: still });
