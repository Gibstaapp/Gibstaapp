/**
 * How long until prices and hours show at Mammoth Lakes? Local static build (node scripts/smoke/serve.mjs), live data files,
 * read-only Worker (only GET goes through).
 *   npx tsx scripts/smoke/mammoth-wait.ts
 */
import { chromium } from 'playwright';

const URL = process.env.SWEEP_URL ?? 'http://localhost:4173/Gibstaapp/';
const LIVE = 'https://gibstaapp.github.io/Gibstaapp/';
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, geolocation: { latitude: 37.6485, longitude: -118.9721 }, permissions: ['geolocation'],
  timezoneId: 'America/Los_Angeles', locale: 'en-US',
});
await ctx.route(/\/data\//, async (route) => {
  const u = route.request().url().replace(/^https?:\/\/[^/]+\/Gibstaapp\//, LIVE);
  try { await route.fulfill({ response: await route.fetch({ url: u }) }); } catch { await route.abort(); }
});
await ctx.route(/workers\.dev/, (r) => (r.request().method() === 'GET' ? r.continue() : r.abort()));
const page = await ctx.newPage();
const t0 = Date.now();
const reqs: string[] = [];
page.on('response', (r) => {
  const u = r.url();
  if (/\.(js|css|png|svg|woff2?)(\?|$)/.test(u)) return;
  reqs.push(`${Math.round((Date.now() - t0) / 100) / 10}s ${r.status()} ${u.replace(/^https?:\/\/[^/]+/, '').slice(0, 90)}`);
});
await page.goto(URL);
await page.getByRole('button', { name: /Let.s go/ }).click();
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(4000);
  const txt = await page.evaluate(() => document.body.innerText);
  const count = /\d+ places[^\n]*/.exec(txt)?.[0];
  console.log(`${Math.round((Date.now() - t0) / 1000)}s`, (count ?? '(no count yet)').slice(0, 110), '|', /Looking up prices[^\n]*/.exec(txt)?.[0]?.slice(0, 70) ?? '');
}
console.log(reqs.join('\n'));
await page.screenshot({ path: 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/sweep2/mammoth-wait.png' });
await browser.close();
