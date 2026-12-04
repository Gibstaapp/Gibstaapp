import { readFileSync } from 'node:fs';
import { structuredAddressProves } from './src/beer/text-hours.ts';
const B = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after10.json', 'utf8'));
const O = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after8.json', 'utf8'));
const nb = new Map(B.venues.map((x: any) => [x.id, x]));
const lost = O.venues.filter((x: any) => /applebee/i.test(x.name) && x.openingHours && !(nb.get(x.id) as any)?.openingHours);
console.log('Applebees lost since run 8:', lost.length);
for (const v of lost.slice(0, 5)) {
  const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' } }); const h = r.ok ? await r.text() : '';
  console.log(String(v.address).slice(0, 30).padEnd(30), r.status, v.website.slice(0, 70), '| proves:', structuredAddressProves(h, v.address));
}
