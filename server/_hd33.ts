import { readFileSync } from 'node:fs';
import { withoutUnprovenSharedHours } from './src/beer/text-hours.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const O = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), P = JSON.parse(readFileSync(SP + 'beer-after7.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after8.json', 'utf8'));
const mb = new Map(B.venues.map((x: any) => [x.id, x])), mo = new Map(O.venues.map((x: any) => [x.id, x]));
// what the function would drop from the PREVIOUS published list (overture-only counts as site hours inside the function)
const r = withoutUnprovenSharedHours(P.venues.map((v: any) => ({ ...v })));
const droppedIds = new Set(P.venues.filter((v: any, i: number) => v.openingHours && !r.venues[i].openingHours).map((v: any) => v.id));
const lostVsPrev = P.venues.filter((v: any) => v.openingHours && mb.get(v.id) && !(mb.get(v.id) as any).openingHours);
const explained = lostVsPrev.filter((v: any) => droppedIds.has(v.id));
console.log({ functionDropsOnPrev: droppedIds.size, actualLostVsPrev: lostVsPrev.length, reproducedByFunction: explained.length });
const unexplained = lostVsPrev.filter((v: any) => !droppedIds.has(v.id));
for (const v of unexplained) console.log('NOT REPRODUCED:', v.name.slice(0, 28).padEnd(28), v.source, '| flag', v.hoursFrom, '| site', (v.website || '').slice(0, 36), '| orig had hours:', !!(mo.get(v.id) as any)?.openingHours);
