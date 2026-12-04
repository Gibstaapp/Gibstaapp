import { readFileSync } from 'node:fs';
import { crawlVenueSites } from './src/beer/websites.ts';
const O = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after8.json', 'utf8'));
const vs = O.venues.filter((x: any) => /applebee/i.test(x.name) && x.openingHours && x.address && /escondido|oceanside/i.test(x.address + x.website)).slice(0, 2).map((v: any) => { const { openingHours, hoursFrom, hoursAddrOk, mapHours, ...r } = v; return r; });
console.log(vs.map((v: any) => v.address + ' ' + v.website.slice(0, 80)));
const r: any = await crawlVenueSites(vs, (m) => { if (/hours|drop/i.test(m)) console.log('LOG', m.slice(0, 160)); }, 2, 'USD', { pdfs: false, renderPages: 0 });
console.log('hours', JSON.stringify(r.hours).slice(0, 300), '| addrOk', JSON.stringify(r.addrOk), '| rejected', JSON.stringify(r.rejectedHours).slice(0, 200), '| sharedDropped', r.sharedDropped);
