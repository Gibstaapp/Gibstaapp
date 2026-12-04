import { readFileSync, readdirSync } from 'node:fs';
import { extractTextHours } from './src/beer/text-hours.ts';
const key = 'thebonnie.com/contact';
const f = readdirSync('data/audit/pages').find((n) => { try { return String(JSON.parse(readFileSync('data/audit/pages/' + n, 'utf8')).url).includes(key); } catch { return false; } });
const t = String(JSON.parse(readFileSync('data/audit/pages/' + f!, 'utf8')).body).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const i = t.search(/HOURS Monday/);
console.log('len', t.length, 'at', i);
for (const cut of [0, 200, 400, 800, 1200, 2000]) { const s = t.slice(Math.max(0, i - cut)); console.log('prefix', cut, !!extractTextHours(s), '| suffix-trim', !!extractTextHours(s.slice(0, 900))); }
console.log(t.slice(Math.max(0, i - 400), i));
console.log('---', t.slice(Math.max(0, i - 1200), Math.max(0, i - 800)));
const P = /\b(?!(?:Business|Store|Opening|Our|Regular|Bar|Normal|Open|Taproom|Tasting|Hours|Today|Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b)([A-Z][A-Za-z']+(?: [A-Z][A-Za-z']+)?) Hours\b/g;
console.log([...t.matchAll(P)].map((m) => m[1]));
