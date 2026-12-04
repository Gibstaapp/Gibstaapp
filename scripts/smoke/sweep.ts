/**
 * UI sweep of a LOCAL static build (npx vite preview --port 4173, built with VITE_STATIC=1) at phone size.
 * Data files (data/**) are fetched from the live site; the Worker is read-only (any POST is aborted).
 * Run: npx tsx scripts/smoke/sweep.ts   Env: SWEEP_OUT screenshot folder, SWEEP_URL.
 */
import { chromium, type Page } from 'playwright';
import { mkdirSync } from 'node:fs';

const URL = process.env.SWEEP_URL ?? 'http://localhost:4173/Gibstaapp/';
const LIVE = 'https://gibstaapp.github.io/Gibstaapp/';
const OUT = process.env.SWEEP_OUT ?? 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/sweep';
mkdirSync(OUT, { recursive: true });
const NOW = new Date('2026-12-04T20:30:00Z'); // 12:30 PM Pacific

const PLACES: Record<string, { tz: string; lat: number; lng: number }> = {
  mammoth: { tz: 'America/Los_Angeles', lat: 37.6485, lng: -118.9721 },
  sandiego: { tz: 'America/Los_Angeles', lat: 32.7157, lng: -117.1611 },
  seattle: { tz: 'America/Los_Angeles', lat: 47.6062, lng: -122.3321 },
  la: { tz: 'America/Los_Angeles', lat: 34.0522, lng: -118.2437 },
  nyc: { tz: 'America/New_York', lat: 40.7128, lng: -74.006 },
};
const only = process.argv[2];
const findings: string[] = [];
const note = (s: string) => { findings.push(s); console.log('  !! ' + s); };

const browser = await chromium.launch({ headless: true });

async function audit(page: Page, where: string) {
  const r = await page.evaluate(() => {
    const out: string[] = [];
    const de = document.documentElement;
    if (de.scrollWidth > window.innerWidth + 1) out.push(`horizontal overflow ${de.scrollWidth}>${window.innerWidth}`);
    const vis = (e: Element) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    for (const e of Array.from(document.querySelectorAll('button, a[href], [role=button], select, input, textarea'))) {
      if (!vis(e)) continue;
      const b = e.getBoundingClientRect();
      const name = (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('title') || (e as HTMLInputElement).placeholder || '').trim();
      const labelled = (e as HTMLInputElement).labels?.length || e.closest('label');
      if (!name && !labelled) out.push(`no accessible name: <${e.tagName.toLowerCase()}> ${e.outerHTML.slice(0, 90)}`);
      const isText = e.tagName === 'A' && !!name && (e as HTMLElement).innerText.length > 0 && e.closest('p, li, span') !== null;
      if ((b.height < 24 || b.width < 24) && !isText && b.right > 0 && b.left < window.innerWidth) out.push(`small target ${Math.round(b.width)}x${Math.round(b.height)}: ${name.slice(0, 40) || e.outerHTML.slice(0, 60)}`);
    }
    for (const e of Array.from(document.querySelectorAll('body *'))) {
      if (!vis(e)) continue;
      const b = e.getBoundingClientRect();
      if (b.right > window.innerWidth + 2 && getComputedStyle(e).position !== 'fixed' && !e.closest('.leaflet-container, [class*=overflow-x], nav')) { out.push(`sticks out right ${Math.round(b.right)}: ${(e as HTMLElement).innerText?.slice(0, 40)}`); break; }
    }
    return out;
  });
  for (const m of Array.from(new Set(r)).slice(0, 12)) note(`${where}: ${m}`);
}

for (const [name, p] of Object.entries(PLACES)) {
  if (only && only !== name) continue;
  console.log(`== ${name}`);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: p.tz, geolocation: { latitude: p.lat, longitude: p.lng }, permissions: ['geolocation'] });
  await ctx.clock.setFixedTime(NOW);
  await ctx.route(/\/data\//, async (route) => {
    const u = route.request().url().replace(/^https?:\/\/[^/]+\/Gibstaapp\//, LIVE);
    try { await route.fulfill({ response: await route.fetch({ url: u }) }); } catch { await route.abort(); }
  });
  await ctx.route(/workers\.dev/, (route) => {
    const m = route.request().method();
    if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') { note(`${name}: blocked ${m} ${route.request().url()}`); return route.abort(); }
    return route.continue();
  });
  await ctx.addInitScript("window.__name = (f) => f;");
  const page = await ctx.newPage();
  page.on("response", (r) => { if (r.status() >= 400 && !/tile|openstreetmap/.test(r.url())) console.log("  [http " + r.status() + "] " + r.url().slice(0, 120)); });
  page.on('pageerror', (e) => note(`${name}: pageerror ${e.message}`));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`  [${m.type()}] ${m.text().slice(0, 200)}`); if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) note(`${name}: console.error ${m.text().slice(0, 160)}`); });
  page.on('requestfailed', (r) => { if (!/tile|openstreetmap|overpass/.test(r.url())) console.log(`  [reqfail] ${r.url().slice(0, 120)}`); });
  const shot = (n: string) => page.screenshot({ path: `${OUT}/${name}-${n}.png` });
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await shot('0-first');
  const go = page.getByRole('button', { name: /Let's go/ });
  await go.first().waitFor({ timeout: 15000 }).catch(() => note(`${name}: no Welcome button`));
  await audit(page, `${name} welcome`);
  await go.first().click().catch(() => {});
  await page.getByText(/places|No |Open|Loading/).first().waitFor({ timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(6000);
  console.log(`  first render+settle ${Date.now() - t0} ms`);
  for (let i = 0; i < 3; i++) { const n = page.getByRole('button', { name: /^Nice/ }); if (!(await n.count())) break; await n.first().click().catch(() => {}); await page.waitForTimeout(400); }
  await shot('1-home');
  await audit(page, `${name} home`);
  console.log('  home text: ' + (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300));

  for (const view of ['List', 'Map', 'Compass']) {
    const b = page.getByRole('button', { name: view, exact: true });
    if (!(await b.count())) { note(`${name}: no ${view} button`); continue; }
    await b.first().click(); await page.waitForTimeout(2500);
    await shot(`2-${view}`);
    await audit(page, `${name} ${view}`);
  }
  await page.getByRole('button', { name: 'List', exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(1500);
  // filters: count text vs cards
  const body = async () => (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  for (const f of [/Open now/i, /With prices/i]) {
    const chip = page.getByRole("switch", { name: f }).first();
    if (await chip.count()) { await chip.click(); await page.waitForTimeout(1200); console.log(`  after ${f}: ` + (await body()).slice(0, 220)); await shot(`3-${String(f).replace(/\W/g, '')}`); await chip.click(); await page.waitForTimeout(600); }
    else console.log(`  (no ${f} chip)`);
  }
  // Show all
  const sa = page.getByRole("button", { name: "Show all" });
  if (await sa.count()) { await sa.first().click(); await page.waitForTimeout(1500); console.log("  after Show all: " + (await body()).slice(0, 200)); await shot("3-showall"); }
  // place detail
  const card = page.locator('main [role=button], main article, main li').first();
  if (await card.count()) { await card.click().catch(() => {}); await page.waitForTimeout(1200); await shot('4-detail'); await audit(page, `${name} detail`);
    const rep = page.getByRole("button", { name: /Report a price/ }); if (await rep.count()) { await rep.first().click(); await page.waitForTimeout(800); await shot("4-report"); await audit(page, `${name} report form`); }
    await page.keyboard.press("Escape"); await page.waitForTimeout(500);
    const still = await page.getByRole("button", { name: "Compass", exact: true }).count();
    const sheetOpen = await page.locator("text=Prices we know").count();
    console.log("  after Escape sheet open: " + sheetOpen);
    if (sheetOpen) { await page.goBack().catch(() => {}); await page.waitForTimeout(800); console.log("  after back sheet open: " + (await page.locator("text=Prices we know").count()) + " url " + page.url()); }
  }
  // other tabs
  for (const tab of ['Badges', 'History', 'Settings']) {
    await page.locator('nav').getByRole('button', { name: tab }).click().catch(() => note(`${name}: no ${tab} tab`));
    await page.waitForTimeout(1500); await shot(`5-${tab}`); await audit(page, `${name} ${tab}`);
  }
  await page.locator('nav').getByRole('button', { name: 'Deals' }).click();
  const weed = page.getByRole('button', { name: /Weed/ }).first();
  if (await weed.count()) {
    await weed.click(); await page.waitForTimeout(6000); await shot('6-weed'); await audit(page, `${name} weed`);
    console.log('  weed text: ' + (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 260));
    for (const view of ['List', 'Map', 'Compass']) { const b = page.getByRole('button', { name: view, exact: true }); if (await b.count()) { await b.first().click(); await page.waitForTimeout(2000); await shot(`6-weed-${view}`); await audit(page, `${name} weed ${view}`); } }
  }
  await ctx.close();
}
await browser.close();
console.log('\nFINDINGS', findings.length); for (const f of findings) console.log(' - ' + f);
