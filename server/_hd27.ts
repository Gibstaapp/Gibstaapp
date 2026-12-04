import { readFileSync } from 'node:fs';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const A = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after5.json', 'utf8'));
const nb = new Map(B.venues.map((x: any) => [x.id, x]));
const lost = A.venues.filter((x: any) => x.openingHours && nb.get(x.id) && !(nb.get(x.id) as any).openingHours && x.source === 'osm');
let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const flagged = B.venues.filter((x: any) => x.source === 'osm' && x.hoursFrom === 'site' && x.openingHours).sort(() => rnd() - 0.5).slice(0, 20);
const osm = async (id: string) => { const [, t, n] = /osm:(node|way|relation)\/(\d+)/.exec(id)!; try { const r = await fetch(`https://api.openstreetmap.org/api/0.6/${t}/${n}.json`, { headers: { 'User-Agent': 'gibstaapp-check/1.0' }, signal: AbortSignal.timeout(15000) }); if (!r.ok) return 'HTTP ' + r.status; const j: any = await r.json(); return j.elements?.[0]?.tags?.opening_hours ?? 'none'; } catch (e: any) { return 'ERR'; } };
console.log('--- lost OSM-sourced:', lost.length);
let lostWithOsm = 0;
for (const x of lost) { const h = await osm(x.id); if (h !== 'none') lostWithOsm++; console.log(x.id.padEnd(24), x.name.slice(0, 26).padEnd(26), 'OSM opening_hours:', h.slice(0, 50)); await new Promise((r) => setTimeout(r, 1100)); }
console.log('--- 20 random OSM-sourced places flagged hoursFrom=site');
let flagWithOsm = 0;
for (const x of flagged) { const h = await osm(x.id); if (h !== 'none') flagWithOsm++; console.log(x.id.padEnd(24), x.name.slice(0, 24).padEnd(24), 'OSM:', h.slice(0, 30).padEnd(30), '| ours:', x.openingHours.slice(0, 30)); await new Promise((r) => setTimeout(r, 1100)); }
console.log({ lostWithOsmHours: lostWithOsm, lostChecked: lost.length, flaggedWithOsmHours: flagWithOsm, flaggedChecked: flagged.length });
