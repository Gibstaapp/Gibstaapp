import { readFileSync, readdirSync } from 'node:fs';
import { extractSiteHours } from './src/beer/site-hours.ts';
const D = 'S:/Gibstaapp-dev/server/data/audit/pages/';
let n = 0, ok = 0, miss = 0;
const shown: string[] = [];
for (const f of readdirSync(D)) {
  let j: any; try { j = JSON.parse(readFileSync(D + f, 'utf8')); } catch { continue; }
  const b = String(j.body ?? j.html ?? j.text ?? '');
  const spec = /openingHoursSpecification/i.test(b);
  const m = /"openingHours"\s*:\s*(\[[^\]]*\]|"[^"]*")/i.exec(b);
  const str = !!m && /\d/.test(m[1]);
  if (!spec && !str) continue;
  n++;
  const h = extractSiteHours(b);
  if (h) ok++; else { miss++; if (shown.length < 8) { const i = b.search(/openingHours/i); shown.push((j.url ?? f) + ' :: ' + b.slice(i, i + 330).replace(/\s+/g, ' ')); } }
}
console.log({ pagesWithData: n, parsed: ok, notParsed: miss });
for (const s of shown) console.log('-', s);
