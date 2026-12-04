import { readFileSync } from 'node:fs';
import { crawlVenueSites } from './src/beer/websites.ts';
const O = JSON.parse(readFileSync('C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/beer-after10.json', 'utf8'));
const vs = O.venues.filter((x: any) => /applebee/i.test(x.name) && x.website && x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8).map((v: any) => { const { openingHours, hoursFrom, hoursAddrOk, mapHours, ...r } = v; return r; });
console.log('SD Applebees', vs.length, 'with address', vs.filter((v: any) => v.address).length);
const r: any = await crawlVenueSites(vs, () => {}, 12, 'USD');
const ok = vs.filter((v: any) => r.hours[v.id]);
console.log('got hours', ok.length, '| proof', ok.filter((v: any) => r.addrOk[v.id]).length, '| sharedDropped', r.sharedDropped, '| rejected', Object.keys(r.rejectedHours).length);
for (const v of vs) console.log(String(v.address).slice(0, 26).padEnd(26), 'hours', !!r.hours[v.id], 'proof', !!r.addrOk[v.id], v.website.slice(-30));
