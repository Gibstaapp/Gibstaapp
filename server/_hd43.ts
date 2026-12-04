import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { CLOSED_FOR_GOOD } from './src/beer/site-links.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const O = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after12.json', 'utf8'));
const mb = new Set(B.venues.map((x: any) => x.id));
const sea = (x: any) => x.lat > 47 && x.lat < 48.2 && x.lng < -122 && x.lng > -123;
for (const v of O.venues.filter((x: any) => sea(x) && !mb.has(x.id) && x.source === 'osm')) {
  let note = 'no website';
  if (v.website) { try { const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(12000) }); const t = htmlToText(await r.text()); note = `status ${r.status} closedForGood=${CLOSED_FOR_GOOD.test(t)} textLen=${t.length}`; } catch (e) { note = 'error ' + (e as Error).message; } }
  console.log(v.name.slice(0, 18).padEnd(18), note.slice(0, 230));
}
