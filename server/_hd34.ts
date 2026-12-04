import { readFileSync } from 'node:fs';
import { addressKey } from './src/beer/text-hours.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const O = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8')), B = JSON.parse(readFileSync(SP + 'beer-after14.json', 'utf8'));
const mo = new Map(O.venues.map((x: any) => [x.id, x]));
const nonMap = (x: any) => x.openingHours && (x.hoursFrom === 'site' || x.source === 'overture' || (mo.has(x.id) && !(mo.get(x.id) as any).openingHours));
const pageOf = (u: string) => { try { const y = new URL(u); return y.hostname.replace(/^www\./, '') + y.pathname.replace(/\/+$/, ''); } catch { return ''; } };
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
for (const [label, keyf] of [['per page', pageOf], ['per host', hostOf]] as const) {
  const g = new Map<string, any[]>();
  for (const x of B.venues) { if (!x.website || !nonMap(x)) continue; const k = keyf(x.website) + '|' + x.openingHours; g.set(k, [...(g.get(k) ?? []), x]); }
  let unproven = 0, proven = 0; const ex: string[] = [];
  for (const v of g.values()) { if (new Set(v.filter((x) => x.address).map((x) => addressKey(x.address))).size < 2) continue; if (v.every((x) => x.hoursAddrOk)) proven++; else { unproven++; if (ex.length < 6) ex.push(v.map((x) => x.name.slice(0, 14)).join('/')); } }
  console.log(label, '| unproven groups (real addressKey):', unproven, '| proven:', proven, '| e.g.', ex.join(' ; '));
}
