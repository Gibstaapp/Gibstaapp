import { readFileSync } from 'node:fs';
import { addressKey, withoutUnprovenSharedHours } from './src/beer/text-hours.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const O = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after12.json', 'utf8'));
const region = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8 ? 'SD' : x.lat > 47 && x.lat < 48.2 && x.lng < -122 && x.lng > -123 ? 'Seattle' : x.lat > 40.4 && x.lat < 41 && x.lng > -74.4 && x.lng < -73.6 ? 'NYC' : 'other';
const hostOf = (u?: string) => { try { return new URL(u!).hostname.replace(/^www\./, ''); } catch { return ''; } };
const mb = new Map(B.venues.map((x: any) => [x.id, x]));
const losses = O.venues.filter((o: any) => o.openingHours && mb.has(o.id) && !(mb.get(o.id) as any).openingHours);
// (a) the real function over the ORIGINAL venues, every original hours line treated as the site's
const asSite = O.venues.map((v: any) => v.openingHours ? { ...v, hoursFrom: 'site' as const } : v);
const kept = new Set(withoutUnprovenSharedHours(asSite).venues.filter((v: any) => v.openingHours).map((v: any) => v.id));
// (b) twin test inside the original data
const groups = new Map<string, any[]>();
for (const v of O.venues) if (v.openingHours && v.website) { const k = hostOf(v.website) + '|' + v.openingHours; groups.set(k, [...(groups.get(k) ?? []), v]); }
const twin = new Set<string>();
for (const g of groups.values()) if (new Set(g.filter((x) => x.address).map((x) => addressKey(x.address))).size >= 2) for (const x of g) twin.add(x.id);
const tally: Record<string, Record<string, any[]>> = {};
for (const o of losses) {
  const r = region(o);
  const k = !kept.has(o.id) ? 'A rule function drops it (reproduced)' : twin.has(o.id) ? 'B twin: same host, identical hours, different address' : 'C neither';
  ((tally[r] ??= {})[k] ??= []).push(o);
}
for (const [r, b] of Object.entries(tally)) { console.log('==', r); for (const [k, v] of Object.entries(b)) console.log('  ', String(v.length).padStart(3), k, k.startsWith('C') ? '| ' + v.map((x) => x.name + ' ' + hostOf(x.website)).join(' ; ') : ''); }
