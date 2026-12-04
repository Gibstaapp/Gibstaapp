import { readFileSync } from 'node:fs';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const O = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after14.json', 'utf8'));
const mb = new Map(B.venues.map((x: any) => [x.id, x]));
const region = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8 ? 'SD' : x.lat > 47 && x.lat < 48.2 && x.lng < -122 && x.lng > -123 ? 'Seattle' : x.lat > 40.4 && x.lat < 41 && x.lng > -74.4 && x.lng < -73.6 ? 'NYC' : 'other';
const lost = O.venues.filter((o: any) => o.openingHours && o.source === 'osm' && mb.has(o.id) && !(mb.get(o.id) as any).openingHours);
console.log('OSM-sourced hours losses', lost.length);
const tally: Record<string, { n: number; tagged: string[]; fail: number }> = {};
for (const o of lost) {
  const m = /osm:(node|way|relation)\/(\d+)/.exec(o.id); const r = region(o); const t = (tally[r] ??= { n: 0, tagged: [], fail: 0 }); t.n++;
  if (!m) { t.fail++; continue; }
  try {
    const res = await fetch(`https://api.openstreetmap.org/api/0.6/${m[1]}/${m[2]}.json`, { headers: { 'User-Agent': 'GibstaappAudit/1.0' } });
    if (!res.ok) { t.fail++; } else { const tags = (await res.json()).elements[0].tags ?? {}; if (tags.opening_hours) t.tagged.push(`${o.name} ${o.id} :: ${String(tags.opening_hours).slice(0, 40)} | ours=${String(o.openingHours).slice(0, 30)} | now map=${(mb.get(o.id) as any).mapHours ?? '-'}`); }
  } catch { t.fail++; }
  await new Promise((s) => setTimeout(s, 1100));
}
console.log(JSON.stringify(Object.fromEntries(Object.entries(tally).map(([k, v]) => [k, { checked: v.n, tagged: v.tagged.length, fetchFail: v.fail }]))));
for (const t of Object.values(tally)) for (const x of t.tagged) console.log('TAGGED', x);
