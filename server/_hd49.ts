import { readFileSync } from 'node:fs';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const A = JSON.parse(readFileSync(SP + 'beer-after13.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after14.json', 'utf8'));
const region = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8 ? 'SD' : x.lat > 47 && x.lat < 48.2 && x.lng < -122 && x.lng > -123 ? 'Seattle' : x.lat > 40.4 && x.lat < 41 && x.lng > -74.4 && x.lng < -73.6 ? 'NYC' : x.lat > 37 && x.lat < 39 ? 'Athens' : 'other';
const ma = new Map(A.venues.map((x: any) => [x.id, x]));
const c: Record<string, any> = {};
for (const b of B.venues) {
  const a: any = ma.get(b.id); if (!a || a.source !== 'osm' || b.source !== 'osm') continue;
  const r = (c[region(b)] ??= { osmVenues: 0, unmarkedBefore: 0, sameHoursNowMarkedSite_noMap: 0, mapHoursGone: 0, hoursLost: 0 });
  r.osmVenues++;
  if (a.openingHours && !a.hoursFrom) { r.unmarkedBefore++; if (b.openingHours === a.openingHours && b.hoursFrom === 'site' && !b.mapHours) r.sameHoursNowMarkedSite_noMap++; if (!b.openingHours) r.hoursLost++; }
  if (a.mapHours && !b.mapHours) r.mapHoursGone++;
}
console.log(JSON.stringify(c, null, 1));
