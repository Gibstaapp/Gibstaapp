import { chromium } from 'playwright';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, geolocation: { latitude: 32.7157, longitude: -117.1611 }, permissions: ['geolocation'] });
const p = await ctx.newPage();
const errs: string[] = [];
p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 160)));
const dots = () => p.evaluate(() => { const r = localStorage.getItem('gib.mapDots'); const s = localStorage.getItem('gib.seenTiles'); return { dots: r ? JSON.parse(r).length : 0, seen: s ? Object.keys(JSON.parse(s)).length : 0 }; });
await p.goto('https://gibstaapp.github.io/Gibstaapp/', { waitUntil: 'networkidle', timeout: 60000 });
await p.getByRole('button', { name: /Let's go/ }).click();
await p.waitForTimeout(6000);
await p.getByText(/^Map$/).first().click();
await p.waitForTimeout(4000);
await p.screenshot({ path: SP + 'ui-8b.png' });
console.log('after SD map:', await dots(), 'canvas present:', await p.locator('canvas.leaflet-zoom-animated').count());
// now somewhere else: Los Angeles
await ctx.setGeolocation({ latitude: 34.0522, longitude: -118.2437 });
await p.reload({ waitUntil: 'networkidle' });
await p.waitForTimeout(6000);
const m = p.getByText(/^Map$/).first(); if (await m.count()) await m.click();
await p.waitForTimeout(8000);
console.log('after LA map:', await dots());
await p.screenshot({ path: SP + 'ui-9b.png' });
// zoom out a lot
const box = await p.locator('.leaflet-container').boundingBox();
if (box) { await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); for (let i = 0; i < 9; i++) { await p.mouse.wheel(0, 400); await p.waitForTimeout(300); } }
await p.waitForTimeout(2500);
await p.screenshot({ path: SP + 'ui-12-minzoom.png' });
console.log('errors:', errs);
await b.close();
