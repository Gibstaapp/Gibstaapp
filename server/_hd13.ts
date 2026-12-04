import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { extractSiteHours } from './src/beer/site-hours.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const d = JSON.parse(readFileSync(S + 'beer-live.json', 'utf8'));
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/)';
for (const [name, path] of [['Clubhouse at Torrey', ''], ['Hills Wine', ''], ['Bine & Vine', '']] as const) {
  const v = d.venues.find((x: any) => x.name.includes(name) && x.website);
  const html = (await (await fetch(v.website + path, { headers: { 'User-Agent': UA } })).text()).slice(0, 600000);
  const ld = extractSiteHours(html);
  const text = htmlToText(html);
  console.log('\n##', v.name, '\n markup:', ld ?? 'none', '\n text  :', extractTextHours(text) ?? 'none');
  if (ld) { const i = html.search(/openingHours/i); console.log(' ld src:', html.slice(i, i + 380).replace(/\s+/g, ' ')); }
  else { const flat = text.replace(/\s+/g, ' '); const m = /(?:mon|monday)[^.]{0,80}\d\s*(?:am|pm)/i.exec(flat); console.log(' near :', m ? flat.slice(Math.max(0, m.index - 80), m.index + 330) : 'n/a'); }
}
