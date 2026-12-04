import { chromium } from 'playwright';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const APP = 'http://127.0.0.1:5199/Gibstaapp/';
const CFG = { latitude: 32.8677581, longitude: -117.2061138 };
const b = await chromium.launch();
const errs: string[] = [];
async function phone(label: string, nick: string | null) {
  const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, timezoneId: 'America/Los_Angeles', geolocation: CFG, permissions: ['geolocation'] });
  // the local app reads the published daily data
  await ctx.route(/\/Gibstaapp\/data\/.*/, async (route) => {
    const u = new URL(route.request().url()).pathname.replace('/Gibstaapp/', '');
    const r = await fetch('https://gibstaapp.github.io/Gibstaapp/' + u); await route.fulfill({ status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: { 'content-type': 'application/json' } });
  });
  await ctx.addInitScript(() => { localStorage.setItem('gib.defaults', '2'); localStorage.setItem('gib.app', 'beer'); localStorage.setItem('gib.beer.view', 'list'); });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(label + ' pageerror: ' + e.message.slice(0, 160)));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(label + ' console: ' + m.text().slice(0, 160)); });
  await p.goto(APP, { waitUntil: 'networkidle', timeout: 60000 });
  const g = p.getByRole('button', { name: /Let's go/ }); if (await g.count()) await g.click();
  await p.waitForTimeout(7000);
  return { ctx, p };
}
const out: Record<string, unknown> = {};
// ---- Gibby: opens the place, checks in, picks a nickname, gets First Here ----
const A = await phone('Gibby', null);
await A.p.getByText(/Chicago Fire Grill/).first().waitFor({ timeout: 20000 });
await A.p.getByText(/Details & report/).first().click(); await A.p.waitForTimeout(2500);
out.sheetShowsEmptyCommunity = /Nobody has checked in here yet/.test(await A.p.locator('body').innerText());
await A.p.screenshot({ path: SP + 'ck-1-sheet-empty.png' });
await A.p.keyboard.press('Escape'); await A.p.waitForTimeout(500);
await A.p.getByText(/Point me/).first().click(); await A.p.waitForTimeout(2500);
await A.p.getByRole('button', { name: /Check in/ }).click(); await A.p.waitForTimeout(1500);
out.nickPromptShown = (await A.p.getByRole('dialog', { name: 'Pick a nickname' }).count()) > 0;
await A.p.screenshot({ path: SP + 'ck-2-nickprompt.png' });
await A.p.getByRole('textbox', { name: 'Nickname' }).fill('Gibby');
await A.p.getByRole('button', { name: /Save and check in/ }).click(); await A.p.waitForTimeout(3500);
const t1 = await A.p.locator('body').innerText();
out.firstHereParty = /First Here/.test(t1);
await A.p.screenshot({ path: SP + 'ck-3-party.png' });
await A.p.getByRole('button', { name: 'Nice' }).click().catch(() => {}); await A.p.waitForTimeout(800);
out.communityLine = (await A.p.locator('body').innerText()).match(/First here:[^\n]*|has been here[^\n]*/g);
await A.p.screenshot({ path: SP + 'ck-4-compass-community.png' });
// ---- Andy: second phone, sees Gibby as first ----
const B = await phone('Andy', 'Andy');
await B.p.getByText(/Chicago Fire Grill/).first().waitFor({ timeout: 20000 });
await B.p.getByText(/Details & report/).first().click(); await B.p.waitForTimeout(3500);
const t2 = await B.p.locator('body').innerText();
out.andySees = t2.match(/First here:[^\n]*|has been here[^\n]*|has been to[^\n]*/g);
await B.p.screenshot({ path: SP + 'ck-5-andy-sheet.png' });
// ---- Badges page for Gibby ----
await A.p.getByText(/Badges/).last().click(); await A.p.waitForTimeout(2500);
const t3 = await A.p.locator('body').innerText();
out.badgesPage = { nickname: /Gibby/.test(t3), firstHereCard: /First Here/.test(t3), summary: t3.match(/Gibby has been to[^\n]*/)?.[0] };
await A.p.screenshot({ path: SP + 'ck-6-badges.png' });
console.log(JSON.stringify(out, null, 1)); console.log('errors:', errs);
await b.close();
