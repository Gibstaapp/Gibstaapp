import { readFileSync } from 'node:fs';
import { extractHappyHour } from './src/beer/extract.ts';
const j = JSON.parse(readFileSync('data/audit/pages/767a8887b8b69c0ea54c9bf377b4c5669f31d878.json', 'utf8'));
const t = String(j.body ?? j.text).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
for (const m of t.matchAll(/happy\s*hour/gi)) console.log((m.index ?? 0), t.slice(Math.max(0, (m.index ?? 0) - 90), (m.index ?? 0) + 90));
for (const w of extractHappyHour(t, {}).windows) console.log(w.start, w.end, JSON.stringify(w.days));
