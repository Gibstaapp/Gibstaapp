import { readFileSync } from 'node:fs';
const S = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const rows = JSON.parse(readFileSync(S + 'hd-rows.json', 'utf8')).filter((r: any) => r.status === 'unreachable');
const UA = 'Mozilla/5.0 (compatible; GibstaappBot/1.0; +https://gibstaapp.github.io/Gibstaapp/) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
let ok = 0;
for (const r of rows) {
  const t0 = Date.now();
  let out = '';
  try {
    const res = await fetch(r.site, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    const body = (await res.text()).length;
    out = `HTTP ${res.status} ${res.headers.get('content-type')?.split(';')[0]} ${body} bytes -> ${res.url.slice(0, 60)}`;
    if (res.ok) ok++;
  } catch (e: any) { out = `FAIL ${(e?.cause?.code ?? e?.name ?? String(e)).toString().slice(0, 40)}`; }
  console.log(`${r.name.slice(0, 28).padEnd(28)} ${String(Date.now() - t0).padStart(6)} ms  ${out}`);
}
console.log({ tried: rows.length, answeredOk: ok });
