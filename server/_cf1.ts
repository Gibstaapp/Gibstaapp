import { chromium } from 'playwright';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, timezoneId: 'America/Los_Angeles', geolocation: { latitude: 32.8714, longitude: -117.2143 }, permissions: ['geolocation'] });
const p = await ctx.newPage();
await p.goto('https://gibstaapp.github.io/Gibstaapp/', { waitUntil: 'networkidle', timeout: 60000 });
const g = p.getByRole('button', { name: /Let's go/ }); if (await g.count()) await g.click();
await p.waitForTimeout(7000);
await p.getByText(/^List$/).first().click(); await p.waitForTimeout(2500);
const txt = async () => (await p.locator('body').innerText());
let t = await txt(); console.log('default filters, Chicago in list:', /Chicago Fire/i.test(t));
console.log(t.replace(/\s+/g, ' ').slice(0, 700));
await p.screenshot({ path: SP + 'cf-1.png' });
for (const name of [/Open now/, /With prices/]) { const c = p.getByText(name).first(); if (await c.count()) { await c.click(); await p.waitForTimeout(1500); t = await txt(); console.log('after toggling', String(name), 'in list:', /Chicago Fire/i.test(t)); } }
await p.screenshot({ path: SP + 'cf-2.png' });
await b.close();
