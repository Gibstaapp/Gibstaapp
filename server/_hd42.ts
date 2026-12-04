import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { anyTraceOfVenue } from './src/beer/hints.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const O = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), P = JSON.parse(readFileSync(SP + 'beer-after10.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after11.json', 'utf8'));
const mb = new Map(B.venues.map((x: any) => [x.id, x]));
const sd = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8;
const gone = P.venues.filter((x: any) => sd(x) && x.source === 'overture' && !mb.has(x.id));
console.log('overture-only SD places in run10 but not now:', gone.length);
for (const v of gone) {
  let status = 'no website', trace = '-', len = 0;
  if (v.website) { try { const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(12000), redirect: 'follow' }); status = String(r.status); if (r.ok) { const h = await r.text(); len = h.length; trace = String(anyTraceOfVenue(v.name, htmlToText(h), v.website)); } } catch (e) { status = 'error ' + (e as Error).message.slice(0, 30); } }
  console.log(v.name.slice(0, 26).padEnd(26), (v.website || '-').slice(0, 40).padEnd(40), 'status', status.padEnd(12), 'len', String(len).padEnd(7), 'trace', trace);
}
