import { readFileSync } from 'node:fs';
import { htmlToText } from './src/beer/extract.ts';
import { closedForGood } from './src/beer/site-links.ts';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const A = JSON.parse(readFileSync(SP + 'beer-after13.json', 'utf8'));
for (const n of ['Hildegard', 'Vogue Tavern', 'Bar Vacilando', 'GMT Tavern']) {
  const v = A.venues.find((x: any) => x.name.includes(n));
  if (!v?.website) { console.log(n, 'no website in after13'); continue; }
  try {
    const r = await fetch(v.website, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GibstaappBot/1.0)' }, signal: AbortSignal.timeout(15000) });
    const t = htmlToText(await r.text()); const m = t.match(/.{0,70}(closed|closing|shut|goodbye|farewell|final day|last day).{0,90}/i);
    console.log(n.padEnd(14), r.status, 'closedForGood', closedForGood(t.slice(0, 4000)), '|', (m?.[0] ?? 'no closure words').replace(/\s+/g, ' '));
  } catch (e) { console.log(n, 'ERR', (e as Error).message); }
}
