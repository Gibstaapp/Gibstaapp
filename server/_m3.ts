import { readFileSync, readdirSync } from 'node:fs';
import { extractTextHours } from './src/beer/text-hours.ts';
for (const [key, label] of [['thebonnie.com/contact', 'bonnie'], ['holymountainbrewing.com/beers', 'holy']]) {
  const f = readdirSync('data/audit/pages').find((n) => { try { return String(JSON.parse(readFileSync('data/audit/pages/' + n, 'utf8')).url).includes(key); } catch { return false; } });
  const t = String(JSON.parse(readFileSync('data/audit/pages/' + f!, 'utf8')).body).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const i = t.search(/HOURS|Monday 4pm/);
  const seg = t.slice(Math.max(0, i - 10), i + 520);
  console.log('##', label, 'full:', extractTextHours(t), '| segment only:', extractTextHours(seg));
  const re = /(?:b[A-Z][A-Za-z.' ]{2,30}) (?:hours)/g; console.log([...t.matchAll(/b([A-Z][A-Za-z']+(?: [A-Z][A-Za-z']+){0,2}) hoursb/g)].map((m) => m[1]).slice(0, 8));
}
