import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/)';
for (const re of [/British Pantry/, /Big Block Brewing/, /Good Society/]) {
  const v = d.venues.find((x: any) => re.test(x.name));
  if (!v) { console.log('not found', re); continue; }
  console.log('\n##', v.name, '|', v.website, '| OSM:', v.openingHours ?? 'none', '| addr:', v.address);
  const r = await fetch(v.website, { headers: { 'User-Agent': UA } }).catch(() => null);
  if (!r) continue;
  const text = htmlToText((await r.text()).slice(0, 600000));
  const flat = text.replace(/\s+/g, ' ');
  console.log('result', extractTextHours(text));
  for (const m of [...flat.matchAll(/\bhours\b/gi)].slice(0, 3)) console.log('  ..', flat.slice(Math.max(0, m.index! - 30), m.index! + 200));
}
