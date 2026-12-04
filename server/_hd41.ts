import { readFileSync } from 'node:fs';
import { crawlVenueSites } from './src/beer/websites.ts';
const O = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after8.json', 'utf8'));
const vs = O.venues.filter((x: any) => /culturebrewingco/.test(x.website || '')).map((v: any) => { const { openingHours, hoursFrom, hoursAddrOk, mapHours, ...r } = v; return r; });
const r: any = await crawlVenueSites(vs, () => {}, 4, 'USD', { pdfs: false, renderPages: 0 });
for (const v of vs) console.log(String(v.address).slice(0, 26).padEnd(26), 'hours', (r.hours[v.id] || 'none').slice(0, 40), '| proof', !!r.addrOk[v.id], '| rejected', (r.rejectedHours[v.id] || '-').slice(0, 40));
