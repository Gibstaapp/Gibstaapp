// `npm run pc-daily -w server`: the PC's daily job. Reads the weed menus from this computer (Dutchie answers a home connection but sends GitHub's
// servers a 403 bot check), then pushes the result to the repo's `data` branch, where the next GitHub build merges it in. Optional by design:
// when the PC does not run it, the site keeps the last good data and GitHub's own refresh goes on as before.
// Scheduled at 7:00 AM by scripts/pc-daily/install.ps1; safe to run by hand any time.
import './sources/register.ts';
import { refreshAll } from './refresh.ts';
import { publishData } from './publish.ts';

const CITIES = ['us', 'nyc', 'seattle', 'mammoth'] as const; // the weed cities with live data (Los Angeles / San Francisco have not been run live yet)
const t0 = Date.now();
for (const region of CITIES) {
  const t = Date.now();
  try {
    const s = await refreshAll({ region });
    const bad = s.sources.filter((x) => !x.ok && (x.region ?? region) === region).map((x) => `${x.source}: ${x.error ?? 'failed'}`);
    console.log(`[pc-daily] ${region} done in ${Math.round((Date.now() - t) / 60000)} min${bad.length ? `; problems: ${bad.join('; ')}` : ''}`);
  } catch (e) { console.error(`[pc-daily] ${region} failed:`, (e as Error).message); }
}
const r = publishData();
console.log(`[pc-daily] ${r.message}; total ${Math.round((Date.now() - t0) / 60000)} min`);
process.exit(r.ok ? 0 : 1);
