import { chromium, type Page, type BrowserContext } from 'playwright';
import { mkdirSync } from 'node:fs';

const OUT = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/hours-verify';
mkdirSync(OUT, { recursive: true });
const URL = 'http://localhost:4173/Gibstaapp/';
const LIVE = 'https://gibstaapp.' + 'git' + 'hub.io/Gibstaapp/';
const WORKER = 'http://127.0.0.1:8790';
const NOW = new Date('2026-12-04T20:30:00Z'); // 12:30 PM Pacific, Friday
const SD = { lat: 32.7157, lng: -117.1611 };
let NOHOURS = '';
const WITHHOURS = 'Rosie Ogradys Irish Pub';

const results: string[] = [];
const check = (ok: boolean, what: string) => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${what}`); console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); };
const posts: string[] = [];

const browser = await chromium.launch({ headless: true });

async function newCtx(storage?: any): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, timezoneId: 'America/Los_Angeles', geolocation: { latitude: SD.lat, longitude: SD.lng }, permissions: ['geolocation'], ...(storage ? { storageState: storage } : {}) });
  await ctx.clock.setFixedTime(NOW);
  await ctx.route(/\/data\//, async (route) => {
    const u = route.request().url().replace(/^https?:\/\/[^/]+\/Gibstaapp\//, LIVE);
    try { await route.fulfill({ response: await route.fetch({ url: u }) }); } catch { await route.abort(); }
  });
  // Never the production Worker for writes; only the local one is reachable.
  await ctx.route(/workers\.dev/, (route) => { console.log('BLOCKED prod ' + route.request().method() + ' ' + route.request().url()); return route.abort(); });
  await ctx.route(/127\.0\.0\.1:8790/, (route) => { const m = route.request().method(); if (m !== 'GET') posts.push(`${m} ${route.request().url().replace(WORKER, '')}`); return route.continue(); });
  await ctx.addInitScript('window.__name = (f) => f;');
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(false, `pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) console.log('  [console.error] ' + m.text().slice(0, 200)); });
  return { ctx, page };
}

async function open(page: Page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const go = page.getByRole('button', { name: /Let's go/ });
  if (await go.first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false)) await go.first().click();
  await page.getByText(/places|No /).first().waitFor({ timeout: 40000 }).catch(() => {});
  await page.waitForTimeout(5000);
  for (let i = 0; i < 3; i++) { const n = page.getByRole('button', { name: /^Nice/ }); if (!(await n.count())) break; await n.first().click().catch(() => {}); await page.waitForTimeout(300); }
  const list = page.getByRole('button', { name: 'List', exact: true });
  if (await list.count()) await list.first().click();
  await page.waitForTimeout(1500);
}
async function openPlace(page: Page, name: string): Promise<boolean> {
  await page.keyboard.press('Escape').catch(() => {});
  let t = page.locator('main').getByText(name, { exact: false }).first();
  if (!(await t.count())) { const sa = page.getByRole('button', { name: 'Show all' }); if (await sa.count()) { await sa.first().click(); await page.waitForTimeout(2500); } t = page.locator('main').getByText(name, { exact: false }).first(); }
  if (!(await t.count())) return false;
  await t.scrollIntoViewIfNeeded().catch(() => {});
  await t.click();
  await page.waitForTimeout(900);
  return (await page.locator('h2', { hasText: name }).count()) > 0;
}
const sheetText = async (page: Page) => (await page.locator('div.fixed.inset-0').first().innerText()).replace(/\s+/g, ' ');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fillDay = async (page: Page, d: string, open: string, close: string) => {
  await page.getByLabel(`${d} opens`, { exact: true }).fill(open);
  await page.getByLabel(`${d} closes`, { exact: true }).fill(close);
};

// ---------- device A ----------
const A = await newCtx();
let page = A.page;
await open(page);
await page.screenshot({ path: `${OUT}/01-list.png` });

// place WITH hours
if (await openPlace(page, WITHHOURS)) {
  const t = await sheetText(page);
  check(!/Report opening hours/.test(t), 'place with map hours: no "Report opening hours" button');
  check(!/Reported by a visitor/.test(t), 'place with map hours: no visitor label');
  await page.screenshot({ path: `${OUT}/02-place-with-hours.png` });
} else check(false, `could not open ${WITHHOURS}`);

// place WITHOUT hours
{
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  const divider = page.getByText('No hours listed for the places below');
  await divider.scrollIntoViewIfNeeded();
  const card = page.locator('li:has-text("No hours listed for the places below") + li');
  await card.getByText('Details & report a price').click();
  await page.waitForTimeout(900);
  NOHOURS = (await page.locator('h2').first().innerText()).replace(/^\S+\s+/, '').trim();
  console.log('  no-hours place: ' + NOHOURS);
  check(NOHOURS.length > 0, 'opened ' + NOHOURS);
}
let t = await sheetText(page);
check(/\+ Report opening hours/.test(t), 'no-hours place: button present');
check(/Report a price/i.test(t), 'no-hours place: price report button still present');
await page.screenshot({ path: `${OUT}/03-no-hours-sheet.png` });
await page.getByRole('button', { name: /Report opening hours/ }).click();
await page.waitForTimeout(500);
await page.locator('[data-testid=hours-form]').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${OUT}/04-form-empty.png` });

// empty -> error
await page.getByRole('button', { name: 'Save hours' }).click();
let err = await page.locator('[data-testid=hours-form] .text-red-400').innerText().catch(() => '');
check(/Monday|Fill|enter the times/i.test(err), `empty form error: "${err}"`);

// copy Monday to all days
await fillDay(page, 'Mon', '11:00', '22:00');
await page.getByRole('button', { name: /Copy Mon to all days/ }).click();
const vals: string[] = [];
for (const d of DAYS) vals.push(await page.getByLabel(`${d} opens`, { exact: true }).inputValue() + '-' + await page.getByLabel(`${d} closes`, { exact: true }).inputValue());
check(vals.every((v) => v === '11:00-22:00'), `copy Monday to all days: ${vals.join(' ')}`);

// 22h+ day
await fillDay(page, 'Tue', '08:00', '07:00'); // 23 h overnight, closes 7 AM
await page.getByRole('button', { name: 'Save hours' }).click();
err = await page.locator('[data-testid=hours-form] .text-red-400').innerText().catch(() => '');
check(/Tuesday/.test(err) && /(22 hours|between 5 and 11)/.test(err), `22h+/odd close error: "${err}"`);
await fillDay(page, 'Tue', '00:00', '23:59');
await page.getByRole('button', { name: 'Save hours' }).click();
err = await page.locator('[data-testid=hours-form] .text-red-400').innerText().catch(() => '');
check(/Tuesday.*22 hours/.test(err), `00:00-23:59 error: "${err}"`);
await page.screenshot({ path: `${OUT}/05-form-error.png` });
await fillDay(page, 'Tue', '11:00', '11:00');
await page.getByRole('button', { name: 'Save hours' }).click();
err = await page.locator('[data-testid=hours-form] .text-red-400').innerText().catch(() => '');
check(/same/.test(err), `same open/close error: "${err}"`);

// all closed
for (const d of DAYS) { const c = page.getByLabel(`${d} closed`, { exact: true }); if (!(await c.isChecked())) await c.check(); }
await page.getByRole('button', { name: 'Save hours' }).click();
err = await page.locator('[data-testid=hours-form] .text-red-400').innerText().catch(() => '');
check(/closed/.test(err), `all-closed error: "${err}"`);
check(posts.filter((p) => p.includes('hours-reports')).length === 0, 'no POST sent for invalid forms');

// valid: weekdays 17:00-23:00, Sun closed, Sat 12:00-02:00  (Friday 12:30 PM -> closed now)
for (const d of DAYS) await page.getByLabel(`${d} closed`, { exact: true }).uncheck();
for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) await fillDay(page, d, '17:00', '23:00');
await fillDay(page, 'Sat', '12:00', '02:00');
await page.getByLabel('Sun closed', { exact: true }).check();
{
  const worst = await page.evaluate(() => Math.max(...Array.from(document.querySelectorAll('[data-testid=hours-form] label')).map((l) => l.getBoundingClientRect().right)));
  const form = await page.evaluate(() => { const f = document.querySelector('[data-testid=hours-form]')!; return { right: f.getBoundingClientRect().right, sw: f.scrollWidth, cw: f.clientWidth }; });
  check(worst <= form.right && form.sw <= form.cw + 1, `form rows fit the phone width (Closed label right edge ${Math.round(worst)} <= form edge ${Math.round(form.right)}; scrollWidth ${form.sw}/${form.cw})`);
}
await page.screenshot({ path: `${OUT}/06-form-filled.png` });
await page.getByRole('button', { name: 'Save hours' }).click();
await page.waitForTimeout(2500);
t = await sheetText(page);
console.log('  sheet after submit: ' + t.slice(0, 400));
check(/Reported by a visitor/.test(t), 'after submit: "Reported by a visitor" shown');
check(/Mo-Fr 17:00-23:00; Sa 12:00-02:00; Su off/.test(t), 'after submit: hours text shown');
check(/Opens 5 PM/.test(t.slice(0, 120)), 'Friday 12:30 PM Pacific with 17:00-23:00: shows Opens 5 PM (closed now)');
check(!/Report opening hours/.test(t), 'after submit: report button gone');
check(/remove/.test(t), 'after submit: remove link (my report)');
await page.screenshot({ path: `${OUT}/07-after-submit-closed.png` });
const shared = await (await fetch(`${WORKER}/hours-reports?tiles=327_-1172`)).json() as any;
check(shared.reports.length === 1 && shared.reports[0].hours === 'Mo-Fr 17:00-23:00; Sa 12:00-02:00; Su off', `worker holds it: ${JSON.stringify(shared.reports)}`);
check(posts.some((p) => p.startsWith('POST /hours-reports')), 'POST /hours-reports went to the LOCAL worker');

// reload: still there
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(7000);
await openPlace(page, NOHOURS);
t = await sheetText(page);
check(/Reported by a visitor/.test(t) && /remove/.test(t), 'reload keeps the report (and remove link)');

// remove, then re-report open-now hours
await page.getByRole('button', { name: 'remove' }).click();
await page.waitForTimeout(2000);
t = await sheetText(page);
check(/\+ Report opening hours/.test(t) && !/Reported by a visitor/.test(t), 'after remove: label gone, button back');
const afterRm = await (await fetch(`${WORKER}/hours-reports?tiles=327_-1172`)).json() as any;
check(afterRm.reports.length === 0, 'worker list empty after remove');
check(posts.some((p) => p.startsWith('DELETE /hours-reports/')), 'DELETE went to the LOCAL worker');

await page.getByRole('button', { name: /Report opening hours/ }).click();
await fillDay(page, 'Mon', '11:00', '22:00');
await page.getByRole('button', { name: /Copy Mon to all days/ }).click();
await page.getByRole('button', { name: 'Save hours' }).click();
await page.waitForTimeout(2500);
t = await sheetText(page);
check(/Open/i.test(t.slice(0, 200)) && !/Closed/.test(t.slice(0, 120)), `Friday 12:30 PM with 11:00-22:00: Open (${t.slice(0, 110)})`);
check(/Mo-Su 11:00-22:00/.test(t), 'hours text "Mo-Su 11:00-22:00"');
await page.screenshot({ path: `${OUT}/08-after-submit-open.png` });

// ---------- device B: fresh phone sees the shared report, cannot remove ----------
const B = await newCtx();
await open(B.page);
await openPlace(B.page, NOHOURS);
t = await sheetText(B.page);
check(/Reported by a visitor/.test(t) && /Mo-Su 11:00-22:00/.test(t), 'second phone sees the shared report');
check(!/remove/.test(t), 'second phone has no remove link');
check(!/Report opening hours/.test(t), 'second phone: no report button now');
await B.page.screenshot({ path: `${OUT}/09-second-phone.png` });
// the list card also says open
await B.page.keyboard.press('Escape');
await B.ctx.close();

// ---------- offline submit ----------
const C = await newCtx();
await open(C.page);
await C.page.getByText('No hours listed for the places below').scrollIntoViewIfNeeded();
await C.page.locator('li:has-text("No hours listed for the places below") + li').getByText('Details & report a price').click();
await C.page.waitForTimeout(900);
const OFFPLACE = (await C.page.locator('h2').first().innerText()).replace(/^\S+\s+/, '').trim();
console.log('  offline place: ' + OFFPLACE);
await C.ctx.unroute(/127\.0\.0\.1:8790/);
let offline = true;
await C.ctx.route(/127\.0\.0\.1:8790/, (route) => { const m = route.request().method(); if (offline) return route.abort(); if (m !== 'GET') posts.push(`${m} ${route.request().url().replace(WORKER, '')} (C)`); return route.continue(); });
await C.page.getByRole('button', { name: /Report opening hours/ }).click();
await fillDay(C.page, 'Mon', '12:00', '23:00');
await C.page.getByRole('button', { name: /Copy Mon to all days/ }).click();
await C.page.getByRole('button', { name: 'Save hours' }).click();
await C.page.waitForTimeout(3500);
t = await sheetText(C.page);
check(/Reported by a visitor/.test(t) && /Mo-Su 12:00-23:00/.test(t), 'offline submit: kept and shown on this phone');
const pend = await C.page.evaluate(() => localStorage.getItem('gib.hoursPending'));
check(!!pend && pend.includes('Princess') === false && JSON.parse(pend).length === 1, `offline submit: queued (gib.hoursPending has ${pend ? JSON.parse(pend).length : 0})`);
await C.page.screenshot({ path: `${OUT}/10-offline-submit.png` });
const noneYet = await (await fetch(`${WORKER}/hours-reports?tiles=327_-1172`)).json() as any;
check(noneYet.reports.every((r: any) => !/12:00-23:00/.test(r.hours)), 'offline: nothing reached the worker yet');
offline = false;
await C.page.reload({ waitUntil: 'domcontentloaded' });
await C.page.waitForTimeout(9000);
const afterFlush = await (await fetch(`${WORKER}/hours-reports?tiles=327_-1172`)).json() as any;
check(afterFlush.reports.some((r: any) => r.hours === 'Mo-Su 12:00-23:00'), 'back online: pending report resent to the worker');
const pend2 = await C.page.evaluate(() => localStorage.getItem('gib.hoursPending'));
check(pend2 === '[]', `pending queue emptied (${pend2})`);

// ---------- price report form still works (device C) ----------
await openPlace(C.page, OFFPLACE);
await C.page.getByRole('button', { name: /\+ Report a price/ }).click();
await C.page.waitForTimeout(500);
await C.page.screenshot({ path: OUT + '/11-price-form.png' });
await C.page.getByPlaceholder(/^Beer/).fill('Hours Test IPA');
await C.page.getByPlaceholder('$').first().fill('6.5');
await C.page.getByRole('button', { name: 'Save', exact: true }).click();
await C.page.waitForTimeout(2500);
t = await sheetText(C.page);
check(/Hours Test IPA/.test(t), 'price report: appears on the place after Save');
check(/Reported by a visitor/.test(t), 'price report: hours report still shown beside it');
const reps = await (await fetch(WORKER + '/reports?tiles=327_-1172')).json() as any;
check(reps.reports.some((r: any) => r.item === 'Hours Test IPA' && r.price === 6.5), 'price report: stored by the local worker');
await C.page.screenshot({ path: OUT + '/12-after-price.png' });
await A.ctx.close(); await C.ctx.close(); await browser.close();
console.log('\nPOSTS/DELETES seen:\n  ' + posts.join('\n  '));
console.log('\nSUMMARY');
for (const r of results) console.log(r);
