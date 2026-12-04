import { readFileSync } from 'node:fs';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const A = JSON.parse(readFileSync(SP + 'beer-live.json', 'utf8'));
const lost = JSON.parse(readFileSync(SP + 'lost-ids.json', 'utf8'));
const page = (u?: string) => { try { if (!u) return ''; const x = new URL(u); return x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, ''); } catch { return ''; } };
for (const l of lost) {
  const v = A.venues.find((x: any) => x.id === l.id);
  const sib = A.venues.filter((x: any) => x.id !== v.id && page(x.website) === page(v.website) && x.openingHours === v.openingHours);
  console.log(v.name.slice(0, 24).padEnd(24), 'page', page(v.website).slice(0, 38).padEnd(38), 'addr', String(v.address).slice(0, 22).padEnd(22), 'siblings same page+hours:', sib.map((s: any) => String(s.address).slice(0, 16)).join(' ; '));
}
