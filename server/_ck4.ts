import { chromium } from 'playwright';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, timezoneId: 'America/Los_Angeles', geolocation: { latitude: 32.8677581, longitude: -117.2061138 }, permissions: ['geolocation'] });
await ctx.clock.setFixedTime(new Date('2026-12-04T04:50:00Z')); // 8:50 PM Pacific Dec 3
await ctx.addInitScript(() => { localStorage.setItem('gib.defaults', '2'); localStorage.setItem('gib.app', 'beer'); localStorage.setItem('gib.beer.view', 'map'); });
const p = await ctx.newPage();
await p.goto('https://gibstaapp.github.io/Gibstaapp/', { waitUntil: 'networkidle', timeout: 60000 });
const g = p.getByRole('button', { name: /Let's go/ }); if (await g.count()) await g.click();
await p.waitForTimeout(8000);
const note = p.getByTestId('hidden-note');
console.log('note count', await note.count(), 'visible', await note.count() ? await note.first().isVisible() : false);
if (await note.count()) console.log('note text:', (await note.first().innerText()).slice(0, 300));
await p.screenshot({ path: SP + 'live-map-note.png' });
const show = p.getByRole('button', { name: /Show all/ });
if (await show.count()) { await show.first().click(); await p.waitForTimeout(4000); }
await p.getByText(/^List$/).first().click().catch(()=>{}); await p.waitForTimeout(3000); const t=await p.locator('body').innerText(); console.log('CFG in list after Show all:', /Chicago Fire Grill/.test(t), '| open badge near it:', (t.match(/Chicago Fire Grill[sS]{0,120}/)||[''])[0].replace(/
/g,' | '));
await b.close();
