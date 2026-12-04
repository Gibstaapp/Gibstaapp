import { readFileSync, readdirSync } from 'node:fs';
import { extractTextHours } from './src/beer/text-hours.ts';
const f = readdirSync('data/audit/pages').find((n) => { try { return String(JSON.parse(readFileSync('data/audit/pages/' + n, 'utf8')).url).includes('holymountainbrewing.com/beers'); } catch { return false; } });
const t = String(JSON.parse(readFileSync('data/audit/pages/' + f!, 'utf8')).body).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const i = t.search(/Monday 4pm/);
for (const cut of [0, 100, 300, 600, 1500, 4000]) console.log('prefix', cut, !!extractTextHours(t.slice(Math.max(0, i - cut), i + 400)));
console.log(t.slice(Math.max(0, i - 300), i));
