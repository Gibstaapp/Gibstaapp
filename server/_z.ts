import { readFileSync, readdirSync } from 'node:fs';
for (const key of ['Smarty Pants', 'Smarty']) {
  const fs = readdirSync('data/audit/pages').filter((n) => readFileSync('data/audit/pages/' + n, 'utf8').includes(key));
  for (const f of fs.slice(0, 3)) {
    const raw = String(JSON.parse(readFileSync('data/audit/pages/' + f, 'utf8')).body);
    const t = raw.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    console.log('##', f.slice(0, 6), (raw.match(/openingHours[^\]]{0,160}/) ?? [''])[0], '|', (t.match(/hours[^]{0,200}/i) ?? [''])[0]);
  }
  break;
}
