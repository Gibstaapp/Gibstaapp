import { readFileSync, readdirSync } from 'node:fs';
for (const key of ['Happy Hour(s): Monda', 'Salty Shack Kitchen Hours', 'Miss Shelly']) {
  const f = readdirSync('data/audit/pages').find((n) => readFileSync('data/audit/pages/' + n, 'utf8').includes(key));
  if (!f) { console.log('none', key); continue; }
  const t = String(JSON.parse(readFileSync('data/audit/pages/' + f, 'utf8')).body).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const i = t.search(/happy\s*hour/i); const j = t.indexOf(key.slice(0, 10)); const k = i; 
  for (const m of [...t.matchAll(/happy\s*hour/gi)].slice(0, 2)) console.log('##', key.slice(0, 12), '|', t.slice(m.index, m.index + 230));
}
