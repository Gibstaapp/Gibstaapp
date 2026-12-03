/**
 * Live browser smoke test of the published site. Read-only: no check-ins, no reports, no POSTs to the Worker
 * (any POST to workers.dev is aborted and fails the run).
 *
 * Run from the repo root:  npx tsx scripts/smoke/smoke.ts
 * Env: SMOKE_OUT  screenshot folder, SMOKE_URL  site address.
 * One headless Chromium, one context at a time, strictly sequential (light enough to run beside a crawl).
 */
import { chromium, type BrowserContext, type Page } from 'playwright';
import { mkdirSync } from 'node:fs';

const URL = process.env.SMOKE_URL ?? 'https://gibstaapp.github.io/Gibstaapp/';
const OUT = process.env.SMOKE_OUT ?? 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/smoke';
mkdirSync(OUT, { recursive: true });

const NOW = new Date('2026-12-04T04:50:00Z'); // 8:50 PM Pacific on Dec 3
type Place = { tz: string; lat: number; lng: number };
const SD: Place = { tz: 'America/Los_Angeles', lat: 32.8677581, lng: -117.2061138 };
const NYC: Place = { tz: 'America/New_York', lat: 40.73, lng: -73.99 };
const ATHENS: Place = { tz: 'Europe/Athens', lat: 37.98, lng: 23.73 };

const posts: string[] = [];
const results: { name: string; ok: boolean; why: string }[] = [];
let errors: string[] = [];

const browser = await chromium.launch({ headless: true });

async function open(place: Place, seed: Record<string, string>): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, timezoneId: place.tz, geolocation: { latitude: place.lat, longitude: place.lng }, permissions: ['geolocation'] });
  await ctx.clock.setFixedTime(NOW);
  await ctx.addInitScript((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, { 'gib.defaults': '2', ...seed });
  // Never let a POST reach the Worker: record it, abort it.
  await ctx.route(/workers\.dev/, (route) => {
    const m = route.request().method();
    if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') { posts.push(`${m} ${route.request().url()}`); return route.abort(); }
    return route.continue();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) errors.push(`console: ${m.text()}`); });
  await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 });
  await settle(page);
  return { ctx, page };
}

/** Welcome button, "New badge" dialog, then wait for content to load. */
async function settle(page: Page, ms = 7000) {
  const go = page.getByRole('button', { name: /Let's go/ });
  if (await go.count()) await go.first().click().catch(() => {});
  await page.waitForTimeout(ms);
  for (let i = 0; i < 3; i++) {
    const nice = page.getByRole('button', { name: /^Nice/ });
    if (!(await nice.count())) break;
    await nice.first().click().catch(() => {});
    await page.waitForTimeout(500);
  }
}

async function bodyText(page: Page) { return page.locator('body').innerText(); }

/** Run one view check: errors reset first; checks throw a message on failure. */
async function view(name: string, page: Page, check: (text: string) => Promise<void> | void, wait = 0) {
  errors = [];
  let why = '';
  try {
    if (wait) await page.waitForTimeout(wait);
    const text = await bodyText(page);
    if (!text.trim()) throw new Error('body text is empty');
    await check(text);
    if (errors.length) throw new Error(errors.slice(0, 3).join(' | '));
  } catch (e) { why = (e as Error).message.split('\n')[0]; }
  await page.screenshot({ path: `${OUT}/${name}.png` }).catch(() => {});
  results.push({ name, ok: !why, why });
  console.log(`${why ? 'FAIL' : 'PASS'}  ${name}${why ? '  ' + why : ''}`);
}

function need(text: string, ...landmarks: (string | RegExp)[]) {
  const hit = landmarks.some((l) => (typeof l === 'string' ? text.includes(l) : l.test(text)));
  if (!hit) throw new Error(`none of the landmarks found: ${landmarks.join(' / ')}`);
}

async function nav(page: Page, label: string) {
  await page.locator('nav').getByRole('button', { name: new RegExp(label) }).click();
  await page.waitForTimeout(2500);
}

async function run(name: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) {
    const why = (e as Error).message.split('\n')[0];
    results.push({ name, ok: false, why });
    console.log(`FAIL  ${name}  ${why}`);
  }
}

// (1) San Diego beer: Compass, List, Map
for (const v of ['compass', 'list', 'map']) {
  await run(`sd-beer-${v}`, async () => {
    const { ctx, page } = await open(SD, { 'gib.app': 'beer', 'gib.beer.view': v });
    await view(`sd-beer-${v}`, page, (t) => need(t, 'Compass', 'List', 'Map'));
    if (v === 'list') {
      // detail sheet of one place
      const d = page.getByText(/Details & report/).first();
      await view('sd-beer-detail', page, async () => {
        if (!(await d.count())) throw new Error('no "Details & report" link in the list');
        await d.click();
        await page.waitForTimeout(1500);
        need(await bodyText(page), /report/i, 'Close', 'Check in');
      });
      await page.keyboard.press('Escape').catch(() => {});
    }
    if (v === 'map') {
      await view('sd-beer-hidden-note', page, async () => {
        const note = page.getByTestId('hidden-note');
        if (!(await note.count())) throw new Error('hidden-note not shown (map view)');
        const show = page.getByRole('button', { name: /Show all/ });
        if (!(await show.count())) throw new Error('no "Show all" button');
        await show.first().click();
        await page.waitForTimeout(2500);
      });
    }
    await ctx.close();
  });
}

// (2) Badges (nickname prompt opened, never submitted), (3) History, Settings
await run('tabs', async () => {
  const { ctx, page } = await open(SD, { 'gib.app': 'beer', 'gib.beer.view': 'list' });
  await nav(page, 'Badges');
  await view('sd-badges', page, async () => {
    const pick = page.getByRole('button', { name: /Pick one|Change/ });
    if (!(await pick.count())) throw new Error('no nickname button');
    await pick.first().click();
    await page.waitForTimeout(800);
    if (!(await page.getByLabel('Nickname').count())) throw new Error('nickname field did not open');
    need(await bodyText(page), 'Badges', 'nickname');
    await page.getByRole('button', { name: 'Cancel' }).click(); // never Save
  });
  await nav(page, 'History');
  await view('sd-history', page, (t) => need(t, 'History', 'visit', 'check-in'));
  await nav(page, 'Settings');
  await view('sd-settings', page, (t) => need(t, 'Settings', 'ZIP', 'Discount'));
  await ctx.close();
});

// (4) Weed in San Diego and New York
for (const [n, place] of [['sd', SD], ['nyc', NYC]] as const) {
  await run(`weed-${n}`, async () => {
    const { ctx, page } = await open(place, { 'gib.app': 'weed' });
    await view(`weed-${n}`, page, (t) => {
      need(t, /Stores/, /Deals/);
      if (!/🌿/.test(t) && !/Weed/.test(t)) throw new Error('weed side not shown');
    }, 3000);
    await ctx.close();
  });
}

// (5) Athens beer: euros and km
await run('athens-beer', async () => {
  const { ctx, page } = await open(ATHENS, { 'gib.app': 'beer', 'gib.beer.view': 'list' });
  await view('athens-beer', page, (t) => {
    if (!t.includes('€')) throw new Error('no euro sign');
    if (!/\bkm\b|\d\s?m\b/.test(t)) throw new Error('no km in the text');
    if (/\$\d/.test(t)) throw new Error('a dollar price is shown in Athens');
    if (/\d\s?mi\b/.test(t)) throw new Error('miles shown in Athens');
  });
  await ctx.close();
});

// (6) New York beer
await run('nyc-beer', async () => {
  const { ctx, page } = await open(NYC, { 'gib.app': 'beer', 'gib.beer.view': 'list' });
  await view('nyc-beer', page, (t) => need(t, 'Compass', 'List', 'Map'));
  await ctx.close();
});

await browser.close();

if (posts.length) {
  console.log(`FAIL  no-posts  ${posts.length} POST(s) to the Worker (aborted): ${posts.join(', ')}`);
  results.push({ name: 'no-posts', ok: false, why: posts.join(', ') });
} else {
  console.log('PASS  no-posts');
}
const bad = results.filter((r) => !r.ok);
console.log(`${results.length - bad.length}/${results.length} views passed. Screenshots: ${OUT}`);
process.exit(bad.length ? 1 : 0);
