import { chromium, type Page } from 'playwright';
const APP = 'http://127.0.0.1:5198/Gibstaapp/', WORKER = 'http://127.0.0.1:8790';
const CFG = { latitude: 32.8677581, longitude: -117.2061138 };
const b = await chromium.launch();
const results: Record<string, unknown> = {}; const errs: string[] = [];
async function phone(label: string, whenUtc: string, prefs: Record<string, string>) {
  const c = await b.newContext({ viewport: { width: 412, height: 900 }, timezoneId: 'America/Los_Angeles', geolocation: CFG, permissions: ['geolocation'] });
  await c.clock.setFixedTime(new Date(whenUtc));
  await c.route(/\/Gibstaapp\/data\/.*/, async (route) => {
    const u = new URL(route.request().url()).pathname.replace('/Gibstaapp/', '');
    const r = await fetch('https://gibstaapp.github.io/Gibstaapp/' + u); await route.fulfill({ status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: { 'content-type': 'application/json' } });
  });
  await c.addInitScript((p) => { if (!localStorage.getItem('gib.defaults')) { localStorage.setItem('gib.defaults', '2'); localStorage.setItem('gib.app', 'beer'); localStorage.setItem('gib.beer.view', 'list'); for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v as string); } }, prefs);
  const p = await c.newPage();
  p.on('pageerror', (e) => errs.push(label + ' pageerror: ' + e.message.slice(0, 160)));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|ERR_CONNECTION/.test(m.text())) errs.push(label + ' console: ' + m.text().slice(0, 160)); });
  await p.goto(APP, { waitUntil: 'networkidle', timeout: 60000 });
  const g = p.getByRole('button', { name: /Let's go/ }); if (await g.count()) await g.click();
  await p.waitForTimeout(7000);
  return { c, p };
}
const txt = (p: Page) => p.locator('body').innerText();
const has = async (p: Page, re: RegExp) => re.test(await txt(p));

// A. 8:49 PM Pacific: Open now (default) hides Chicago Fire Grill (closes 8 PM); the note says so; Show all brings it back
{
  const { c, p } = await phone('A-night', '2026-12-03T04:49:00Z', {});
  const note = p.getByTestId('hidden-note');
  results['A note shown at night'] = await note.count() > 0;
  results['A note names closed places'] = /closed now/.test(await note.textContent().catch(() => '') ?? '');
  results['A CFG hidden before'] = !(await has(p, /Chicago Fire Grill/));
  await p.getByRole('button', { name: 'Show all' }).click(); await p.waitForTimeout(6000);
  results['A CFG shown after Show all'] = await has(p, /Chicago Fire Grill/);
  results['A note gone after'] = (await p.getByTestId('hidden-note').count()) === 0;
  results['A saved prefs cleared'] = await p.evaluate(() => localStorage.getItem('gib.beer.open') === '0' && localStorage.getItem('gib.beer.priced') === '0' && localStorage.getItem('gib.beer.kind') === 'all');
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(7000);
  results['A still all after reload'] = (await p.getByTestId('hidden-note').count()) === 0 && await has(p, /Chicago Fire Grill/);
  await c.close();
}
// B. 3 PM Pacific with a saved Bars chip: the restaurant is hidden by the chip; the note says "not bars"
{
  const { c, p } = await phone('B-bars', '2026-12-02T23:00:00Z', { 'gib.beer.kind': 'bar' });
  const t = await p.getByTestId('hidden-note').textContent().catch(() => '') ?? '';
  results['B note says not bars'] = /not bars/.test(t) && !/🍻/.test(t);
  results['B CFG hidden by chip'] = !(await has(p, /Chicago Fire Grill/));
  await p.getByRole('button', { name: 'Show all' }).click(); await p.waitForTimeout(6000);
  results['B CFG shown after Show all'] = await has(p, /Chicago Fire Grill/);
  await c.close();
}
// C. 3 PM Pacific, default filters: Chicago Fire Grill is visible, and no filter is hiding anything it should mention beyond closed/unpriced ones
{
  const { c, p } = await phone('C-day', '2026-12-02T23:00:00Z', {});
  results['C CFG visible at 3 PM'] = await has(p, /Chicago Fire Grill/);
  await c.close();
}
// D. Everything off: no note at all
{
  const { c, p } = await phone('D-off', '2026-12-03T04:49:00Z', { 'gib.beer.open': '0', 'gib.beer.priced': '0', 'gib.beer.kind': 'all' });
  results['D no note with no filters'] = (await p.getByTestId('hidden-note').count()) === 0;
  await c.close();
}
console.log(JSON.stringify(results, null, 1)); console.log('errors:', JSON.stringify(errs));
await b.close();
