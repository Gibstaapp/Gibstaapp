import { readFileSync, readdirSync } from 'node:fs';
import { extractHappyHour } from './src/beer/extract.ts';
for (const key of ["Rosie Ogrady", "Here Today Brewery"]) {
  const f = readdirSync('data/audit/pages').find((n) => readFileSync('data/audit/pages/' + n, 'utf8').includes(key));
  if (!f) { console.log('no page for', key); continue; }
  const j = JSON.parse(readFileSync('data/audit/pages/' + f, 'utf8'));
  const t = String(j.body ?? j.text).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  console.log('##', key, j.url);
  for (const m of [...t.matchAll(/happy\s*hour/gi)].slice(0, 4)) console.log('  @', m.index, t.slice(Math.max(0, m.index - 60), m.index + 190));
  for (const w of extractHappyHour(t, {}).windows) console.log('  =>', w.start, w.end, JSON.stringify(w.days));
}
