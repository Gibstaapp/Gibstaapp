import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { closedForGood } from './src/beer/site-links.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const snaps = ['beer-live', 'beer-after11', 'beer-after12', 'beer-after13', 'beer-after14'].map((f) => JSON.parse(readFileSync(SP + f + '.json', 'utf8')));
const find = (id: string) => { for (const s of snaps) { const v = s.venues.find((x: any) => x.id === id); if (v) return v; } return null; };
for (const id of ['osm:node/13095072201', 'osm:node/11328244011', 'osm:node/5509952292', 'osm:node/2312065981', 'osm:node/2158750144', 'osm:node/5348536354']) {
  const v = find(id); const now = snaps[4].venues.some((x: any) => x.id === id);
  if (!v) { console.log(id, 'never in any snapshot'); continue; }
  let note = 'no website';
  if (v.website) {
    try { const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(15000) }); const t = htmlToText(await r.text()).slice(0, 4000); const m = t.match(/.{0,60}(permanently closed|closed permanently|closed (?:our|its|the) doors|closed for good|now closed).{0,60}/i); note = `${r.status} closedForGood=${closedForGood(t)} ${m ? '"' + m[0].replace(/\s+/g, ' ') + '"' : ''}`; } catch (e) { note = 'ERR ' + (e as Error).message; }
  }
  console.log(v.name.slice(0, 26).padEnd(26), id.padEnd(22), 'inAfter14', now, '|', v.website ?? '-', '|', note);
}
