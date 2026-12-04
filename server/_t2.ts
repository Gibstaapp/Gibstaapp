import { htmlToText } from './src/beer/extract.ts';
import { extractTextHours } from './src/beer/text-hours.ts';
const urls = process.argv.slice(2);
for (const u of urls) {
  try {
    const h = await (await fetch(u, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0 Chrome/124' } })).text();
    const t = htmlToText(h).replace(/\s+/g, ' ');
    const m = [...t.matchAll(/.{0,80}\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b[^.]{0,50}\d{1,2}(:\d{2})?\s?(am|pm).{0,120}/ig)].slice(0, 2).map((x) => x[0]);
    console.log('\n##', u, '=>', extractTextHours(t)); for (const s of m) console.log('   ', s);
  } catch (e) { console.log(u, 'ERR'); }
}
