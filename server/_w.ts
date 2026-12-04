import { readFileSync, readdirSync } from 'node:fs';
for (const key of ['Cotto Belltown', 'Happy Hour everyday f', 'Stops from 2-2:30pm']) {
  const f = readdirSync('data/audit/pages').find((n) => readFileSync('data/audit/pages/' + n, 'utf8').includes(key));
  if (!f) { console.log('none', key); continue; }
  const t = String(JSON.parse(readFileSync('data/audit/pages/' + f, 'utf8')).body).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const m = t.match(/happy\s*hours?\s*(?:everyday|mon|4-6|:)?/i); const i = t.search(new RegExp(key.slice(0, 8).replace(/[^\w ]/g, '.'), 'i'));
  for (const mm of [...t.matchAll(/happy\s*hours?/gi)].slice(0, 3)) console.log('##', key.slice(0, 10), '|', t.slice(mm.index, mm.index + 200));
}
