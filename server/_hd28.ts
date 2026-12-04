import { readFileSync } from 'node:fs';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const lost = JSON.parse(readFileSync(SP + 'lost9.json', 'utf8')).filter((x: any) => x.src === 'osm');
let withOsm = 0;
for (const x of lost) {
  const [, t, n] = /osm:(node|way|relation)\/(\d+)/.exec(x.id)!;
  const r = await fetch(`https://api.openstreetmap.org/api/0.6/${t}/${n}.json`, { headers: { 'User-Agent': 'gibstaapp-check/1.0' } }); const j: any = r.ok ? await r.json() : null;
  const h = j?.elements?.[0]?.tags?.opening_hours; if (h) withOsm++;
  console.log(x.name.slice(0, 28).padEnd(28), r.ok ? (h ?? 'none') : 'HTTP ' + r.status);
  await new Promise((s) => setTimeout(s, 1100));
}
console.log({ osmLost: lost.length, withOsmHours: withOsm });
