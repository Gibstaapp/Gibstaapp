import { chromium } from 'playwright';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, timezoneId: 'America/Los_Angeles', geolocation: { latitude: 32.8714, longitude: -117.2143 }, permissions: ['geolocation'] });
const p = await ctx.newPage();
const has = async () => /Chicago Fire/i.test(await p.locator('body').innerText());
await p.goto('https://gibstaapp.github.io/Gibstaapp/', { waitUntil: 'networkidle', timeout: 60000 });
const g = p.getByRole('button', { name: /Let's go/ }); if (await g.count()) await g.click();
await p.waitForTimeout(7000); await p.getByText(/^List$/).first().click(); await p.waitForTimeout(2500);
console.log('visit 1:', await has());
// visit 2: reload with the saved squares, then age them past a day and reload (the "rescan when you are there" path)
await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(7000); await p.getByText(/^List$/).first().click(); await p.waitForTimeout(2500);
console.log('visit 2 (cached):', await has());
await p.evaluate(async () => { const dbs = await indexedDB.databases(); const out: string[] = []; for (const d of dbs) out.push(d.name!); localStorage.setItem('gib.dbg', out.join(',')); });
console.log('dbs', await p.evaluate(() => localStorage.getItem('gib.dbg')));
await p.screenshot({ path: 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/cf-3.png' });
await b.close();
