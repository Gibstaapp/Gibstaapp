/** Failure-mode sweep of the local static build: no location, data down, Worker down, offline reload. Same setup as sweep.ts. */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const URL = process.env.SWEEP_URL ?? 'http://localhost:4173/Gibstaapp/';
const LIVE = 'https://gibstaapp.github.io/Gibstaapp/';
const OUT = process.env.SWEEP_OUT ?? 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/sweep';
mkdirSync(OUT, { recursive: true });
const NOW = new Date('2026-12-04T20:30:00Z');
const browser = await chromium.launch({ headless: true });

type Opts = { geo: boolean; data: 'ok' | 'down' | 'slow'; worker: 'ok' | 'down' };
async function run(name: string, o: Opts, after?: (page: import('playwright').Page, ctx: import('playwright').BrowserContext) => Promise<void>) {
  console.log(`== ${name}`);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: 'America/Los_Angeles',
    ...(o.geo ? { geolocation: { latitude: 32.7157, longitude: -117.1611 }, permissions: ['geolocation'] } : {}) });
  await ctx.clock.setFixedTime(NOW);
  await ctx.addInitScript('window.__name = (f) => f;');
  await ctx.route(/\/data\//, async (route) => {
    if (o.data === 'down') return route.abort();
    if (o.data === 'slow') await new Promise((r) => setTimeout(r, 6000));
    const u = route.request().url().replace(/^https?:\/\/[^/]+\/Gibstaapp\//, LIVE);
    try { await route.fulfill({ response: await route.fetch({ url: u }) }); } catch { await route.abort(); }
  });
  await ctx.route(/workers\.dev/, (route) => (o.worker === 'down' || route.request().method() !== 'GET' ? route.abort() : route.continue()));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  !! pageerror ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) console.log('  !! console.error ' + m.text().slice(0, 200)); });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  const go = page.getByRole('button', { name: /Let's go/ });
  await go.first().waitFor({ timeout: 15000 }).catch(() => console.log('  no welcome'));
  await go.first().click().catch(() => {});
  await page.waitForTimeout(o.data === 'slow' ? 2500 : 7000);
  await page.screenshot({ path: `${OUT}/fail-${name}-a.png` });
  console.log('  main: ' + (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 420));
  if (o.data === 'slow') { await page.waitForTimeout(9000); await page.screenshot({ path: `${OUT}/fail-${name}-b.png` }); console.log('  after slow: ' + (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300) + ` (${Date.now() - t0} ms)`); }
  if (after) await after(page, ctx);
  await ctx.close();
}

await run('nogeo', { geo: false, data: 'ok', worker: 'ok' });
await run('datadown', { geo: true, data: 'down', worker: 'ok' });
await run('slowdata', { geo: true, data: 'slow', worker: 'ok' });
await run('workerdown', { geo: true, data: 'ok', worker: 'down' }, async (page) => {
  const card = page.getByRole('button', { name: 'List', exact: true }); await card.first().click(); await page.waitForTimeout(1500);
  await page.locator('main article').first().click(); await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/fail-workerdown-detail.png` });
  console.log('  detail: ' + (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 500));
});
await run('offline-reload', { geo: true, data: 'ok', worker: 'ok' }, async (page, ctx) => {
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' }).catch((e) => console.log('  reload failed: ' + String(e).slice(0, 100)));
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${OUT}/fail-offline-reload.png` });
  console.log('  offline: ' + (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400));
});
await browser.close();
