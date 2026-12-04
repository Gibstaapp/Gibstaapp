import { readFileSync } from 'node:fs';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const O = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after12.json', 'utf8'));
const region = (x: any) => x.lat > 32.5 && x.lat < 33.3 && x.lng > -117.45 && x.lng < -116.8 ? 'SD' : x.lat > 47 && x.lat < 48.2 && x.lng < -122 && x.lng > -123 ? 'Seattle' : x.lat > 40.4 && x.lat < 41 && x.lng > -74.4 && x.lng < -73.6 ? 'NYC' : 'other';
const mb = new Map(B.venues.map((x: any) => [x.id, x]));
const hostOf = (u?: string) => { try { return new URL(u!).hostname.replace(/^www\./, ''); } catch { return ''; } };
const byHostNow = new Map<string, number>();
for (const v of B.venues) if (v.website) byHostNow.set(hostOf(v.website), (byHostNow.get(hostOf(v.website)) ?? 0) + 1);
const out: Record<string, Record<string, string[]>> = {};
for (const o of O.venues) {
  if (!o.openingHours) continue;
  const n: any = mb.get(o.id);
  if (!n || n.openingHours) continue;
  const r = region(o);
  const host = hostOf(o.website || n.website);
  const shared = host && (byHostNow.get(host) ?? 0) >= 2;
  const bucket =
    shared && /applebee|chili|olive garden|buffalo wild|bj's|red robin|outback|texas roadhouse|denny|ihop|tgi|hooters|dave/i.test(o.name) ? 'chain restaurant on a store-locator host (proof needs the address on the page)' :
    shared ? 'shared-host block, dropped by rule (several places on one site)' :
    !n.website ? 'no website now' :
    n.kind === 'restaurant' ? 'restaurant, site shows no hours now (unique host)' : 'bar, site shows no hours now (unique host, unknown)';
  ((out[r] ??= {})[bucket] ??= []).push(`${o.name} [${o.hoursFrom ?? '-'}/${o.source}] ${host}`);
}
for (const [r, b] of Object.entries(out)) { console.log('==', r); for (const [k, v] of Object.entries(b)) console.log('  ', String(v.length).padStart(3), k, '| e.g.', v.slice(0, 3).join(' ; ')); }
