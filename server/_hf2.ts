import { chromium } from 'playwright';
const APP = 'http://127.0.0.1:5198/Gibstaapp/', WORKER = 'http://127.0.0.1:8790';
const CFG = { latitude: 32.8677581, longitude: -117.2061138 };
const b = await chromium.launch(); const results: Record<string, unknown> = {}; const errs: string[] = []; const posts: string[] = [];
const c = await b.newContext({ viewport: { width: 412, height: 900 }, timezoneId: 'America/Los_Angeles', geolocation: CFG, permissions: ['geolocation'] });
await c.clock.setFixedTime(new Date('2026-12-02T23:00:00Z'));
await c.route(/\/Gibstaapp\/data\/.*/, async (route) => { const u = new URL(route.request().url()).pathname.replace('/Gibstaapp/', ''); const r = await fetch('https://gibstaapp.github.io/Gibstaapp/' + u); await route.fulfill({ status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: { 'content-type': 'application/json' } }); });
await c.addInitScript(() => { localStorage.setItem('gib.defaults', '2'); localStorage.setItem('gib.app', 'beer'); localStorage.setItem('gib.beer.view', 'list'); });
const p = await c.newPage();
p.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 160)));
p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|ERR_CONNECTION/.test(m.text())) errs.push('console: ' + m.text().slice(0, 160)); });
p.on('request', (r) => { if (r.method() === 'POST' && r.url().startsWith(WORKER + '/people')) posts.push(r.url()); });
await p.goto(APP, { waitUntil: 'networkidle', timeout: 60000 });
const g = p.getByRole('button', { name: /Let's go/ }); if (await g.count()) await g.click();
await p.waitForTimeout(7000);
await p.getByText(/Chicago Fire Grill/).first().waitFor({ timeout: 25000 }); await p.getByText(/Point me/).first().click(); await p.waitForTimeout(2200);
await p.getByRole('button', { name: /Check in/ }).click(); await p.waitForTimeout(1200);
const box = p.getByRole('textbox', { name: 'Nickname' });
for (const bad of ['fuck', 'sh1thead', 'f u c k']) {
  await box.fill(bad); await p.getByRole('button', { name: /Save and check in/ }).click(); await p.waitForTimeout(700);
  results['NickPrompt refuses ' + bad] = /different nickname/.test(await p.locator('body').innerText());
}
results['no request to the service for blocked names'] = posts.length === 0;
await box.fill('Scunthorpe'); await p.getByRole('button', { name: /Save and check in/ }).click(); await p.waitForTimeout(2500);
results['allowed lookalike accepted (code screen)'] = /Got it, check in/.test(await p.locator('body').innerText());
await p.getByRole('button', { name: /Got it, check in/ }).click(); await p.waitForTimeout(3500);
await p.getByRole('button', { name: 'Nice' }).click({ timeout: 4000 }).catch(() => {}); await p.waitForTimeout(500);
await p.getByText(/Badges/).last().click(); await p.waitForTimeout(2200);
// rename attempt in Badges to a blocked name: look for a rename control
const rn = p.getByRole('button', { name: /Change|Rename|Edit/ }).first();
if (await rn.count()) { await rn.click(); await p.waitForTimeout(500); const inp = p.getByRole('textbox').first(); await inp.fill('b1tch'); await p.getByRole('button', { name: /Save/ }).first().click(); await p.waitForTimeout(1500); results['Badges refuses a blocked rename'] = /different nickname/.test(await p.locator('body').innerText()); }
else results['Badges rename control found'] = false;
console.log(JSON.stringify(results, null, 1)); console.log('errors:', JSON.stringify(errs), 'POSTs to /people:', posts.length);
await b.close();
