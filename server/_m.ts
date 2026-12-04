import { readFileSync, readdirSync } from 'node:fs';
import { extractTextHours } from './src/beer/text-hours.ts';
let n = 0, miss = 0; const out: string[] = [];
for (const f of readdirSync('data/audit/pages')) {
  let j: any; try { j = JSON.parse(readFileSync('data/audit/pages/' + f, 'utf8')); } catch { continue; }
  const raw = String(j.body ?? ''); if (raw.length < 500) continue;
  const t = raw.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  n++;
  if (extractTextHours(t) || /openingHours/.test(raw)) continue;
  const m = /\b(?:hours|open)\b[^.]{0,60}\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b[^.]{0,60}\d\s?(?:am|pm|a\.m|p\.m)/i.exec(t);
  if (m) { miss++; if (out.length < 14) out.push(String(j.url).slice(0, 55) + ' | ' + t.slice(m.index, m.index + 150)); }
}
console.log('pages', n, 'no hours extracted but text looks like hours:', miss); console.log(out.join('\n'));
