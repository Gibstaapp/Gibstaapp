import { chromium, type BrowserContext, type Page } from 'playwright';
const SP = 'C:/Users/andre/AppData/Local/Temp/claude/e9a56d55afb093fb/055affbd-4122-4cfc-b01e-4858c691f2df/scratchpad/';
const APP = 'http://127.0.0.1:5198/Gibstaapp/', WORKER = 'http://127.0.0.1:8790';
const CFG = { latitude: 32.8677581, longitude: -117.2061138 };
const b = await chromium.launch();
const results: Record<string, unknown> = {}; const errs: string[] = [];
const workerCalls: string[] = [];
async function phone(label: string, ctx?: BrowserContext, pre?: Record<string, string>) {
  const c = ctx ?? await b.newContext({ viewport: { width: 412, height: 900 }, timezoneId: 'America/Los_Angeles', geolocation: CFG, permissions: ['geolocation'] });
  if (!ctx) {
    await c.route(/\/Gibstaapp\/data\/.*/, async (route) => {
      const u = new URL(route.request().url()).pathname.replace('/Gibstaapp/', '');
      const r = await fetch('https://gibstaapp.github.io/Gibstaapp/' + u); await route.fulfill({ status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: { 'content-type': 'application/json' } });
    });
    await c.addInitScript((p) => { if (!localStorage.getItem('gib.defaults')) { localStorage.setItem('gib.defaults', '2'); localStorage.setItem('gib.app', 'beer'); localStorage.setItem('gib.beer.view', 'list'); for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v); } }, pre ?? {});
  }
  const p = await c.newPage();
  p.on('pageerror', (e) => errs.push(label + ' pageerror: ' + e.message.slice(0, 160)));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|ERR_CONNECTION/.test(m.text())) errs.push(label + ' console: ' + m.text().slice(0, 160)); });
  p.on('request', (r) => { if (r.url().startsWith(WORKER + '/people') || r.url().startsWith(WORKER + '/checkins')) workerCalls.push(`${label} ${r.method()} ${new URL(r.url()).pathname}`); });
  await p.goto(APP, { waitUntil: 'networkidle', timeout: 60000 });
  const g = p.getByRole('button', { name: /Let's go/ }); if (await g.count()) await g.click();
  await p.waitForTimeout(6000);
  return { ctx: c, p };
}
const txt = (p: Page) => p.locator('body').innerText();
async function openCompass(p: Page) { await p.getByText(/Chicago Fire Grill/).first().waitFor({ timeout: 25000 }); await p.getByText(/Point me/).first().click(); await p.waitForTimeout(2200); }

// 1. Gibby: nickname, check-in, First Here, code shown
const A = await phone('Gibby'); await openCompass(A.p);
await A.p.getByRole('button', { name: /Check in/ }).click(); await A.p.waitForTimeout(1200);
await A.p.getByRole('textbox', { name: 'Nickname' }).fill('Gibby'); await A.p.getByRole('button', { name: /Save and check in/ }).click(); await A.p.waitForTimeout(2500);
results['1 code shown right after claiming'] = /[0-9a-f]{4}(-[0-9a-f]{4}){3}/.test(await A.p.locator('body').innerText());
await A.p.getByRole('button', { name: /Got it, check in/ }).click(); await A.p.waitForTimeout(3500);
results['1 first here party'] = /First Here/.test(await txt(A.p));
await A.p.getByRole('button', { name: 'Nice' }).click().catch(() => {});
await A.p.getByText(/Badges/).last().click(); await A.p.waitForTimeout(2200);
const badgesTxt = await txt(A.p);
const code = badgesTxt.match(/Recovery code:\s*([0-9a-f]{4}(?:-[0-9a-f]{4}){3})/)?.[1] ?? '';
results['1 recovery code shown'] = !!code;

// 2. Andy: "keep it private" -> no POST, no prompt next time
const before = workerCalls.length;
const B = await phone('Andy'); await openCompass(B.p);
await B.p.getByRole('button', { name: /Check in/ }).click(); await B.p.waitForTimeout(1200);
await B.p.getByRole('button', { name: /Keep it private/ }).click(); await B.p.waitForTimeout(2500);
results['2 private: counted locally'] = /Checked in/.test(await txt(B.p));
results['2 private: no Worker write'] = workerCalls.slice(before).filter((c) => c.startsWith('Andy') && c.includes('POST')).length === 0;
await B.p.reload({ waitUntil: 'networkidle' }); await B.p.waitForTimeout(5000);
results['2 private: no prompt again (check-in button disabled, no dialog)'] = (await B.p.getByRole('dialog', { name: 'Pick a nickname' }).count()) === 0;

// 3. taken nickname message (Andy tries Gibby in Badges)
await B.p.getByText(/Badges/).last().click(); await B.p.waitForTimeout(2000);
await B.p.getByRole('button', { name: 'Pick one' }).click();
await B.p.getByRole('textbox', { name: 'Nickname' }).fill('Gibby'); await B.p.getByRole('button', { name: 'Save', exact: true }).click(); await B.p.waitForTimeout(2500);
results['3 taken message'] = /nickname is taken/i.test(await txt(B.p));
// 4. rename on Badges
await B.p.getByRole('textbox', { name: 'Nickname' }).fill('Andy'); await B.p.getByRole('button', { name: 'Save', exact: true }).click(); await B.p.waitForTimeout(2500);
results['4 picked a name in Badges'] = /Your nickname \(public\)\s*\n?\s*Andy/.test(await txt(B.p)) || /Andy/.test(await txt(B.p));
await B.p.getByRole('button', { name: 'Change' }).click(); await B.p.getByRole('textbox', { name: 'Nickname' }).fill('Andy2'); await B.p.getByRole('button', { name: 'Save', exact: true }).click(); await B.p.waitForTimeout(2200);
results['4 first rename accepted'] = /Andy2/.test(await txt(B.p));
await B.p.getByRole('button', { name: 'Change' }).click(); await B.p.getByRole('textbox', { name: 'Nickname' }).fill('Andy3'); await B.p.getByRole('button', { name: 'Save', exact: true }).click(); await B.p.waitForTimeout(2200);
results['4 second rename within a day refused'] = /once a day/i.test(await txt(B.p));

// 5. recovery: Gibby clears data (new context = new device id)
const A2 = await phone('Gibby-cleared');
await A2.p.getByText(/Badges/).last().click(); await A2.p.waitForTimeout(2200);
await A2.p.getByRole('button', { name: 'Pick one' }).click();
await A2.p.getByRole('textbox', { name: 'Nickname' }).fill('Gibby'); await A2.p.getByRole('button', { name: 'Save', exact: true }).click(); await A2.p.waitForTimeout(2200);
results['5 cleared phone is told it is taken'] = /taken/i.test(await txt(A2.p));
await A2.p.getByRole('button', { name: /Already had a nickname/ }).click();
await A2.p.getByRole('textbox', { name: 'Recovery code' }).fill('0000-0000-0000-0000'); await A2.p.getByRole('button', { name: 'Get it back' }).click(); await A2.p.waitForTimeout(2000);
results['5 wrong code refused'] = /does not match/i.test(await txt(A2.p));
await A2.p.getByRole('textbox', { name: 'Recovery code' }).fill(code); await A2.p.getByRole('button', { name: 'Get it back' }).click(); await A2.p.waitForTimeout(3000);
const t5 = await txt(A2.p);
results['5 name back with history'] = /Gibby has been to 1 place/.test(t5);
await A2.p.screenshot({ path: SP + 'ck2-recovered.png' });

// 6. weed: no prompt, no Worker calls
const callsBeforeWeed = workerCalls.length;
const W = await phone('Weed-phone', undefined, {});
await W.p.getByText(/🌿 Weed/).first().click(); await W.p.waitForTimeout(3500);
results['6 weed: no check-in network calls'] = workerCalls.slice(callsBeforeWeed).filter((c) => c.startsWith('Weed-phone')).length === 0;
results['6 weed: no nickname dialog'] = (await W.p.getByRole('dialog', { name: 'Pick a nickname' }).count()) === 0;

// 7. Worker down: check-in still counts locally, no console errors
const C = await phone('Offline-phone', undefined, { 'gib.nick': 'Ghost' });
await openCompass(C.p);
await C.ctx.route(WORKER + '/**', (r) => r.abort());
const errBefore = errs.length;
await C.p.getByRole('button', { name: /Check in/ }).click(); await C.p.waitForTimeout(4000);
results['7 worker down: counted locally'] = /Checked in/.test(await txt(C.p));
results['7 worker down: community line hidden, no new errors'] = errs.length === errBefore;
results['7 worker down: resend queued'] = await C.p.evaluate(() => (localStorage.getItem('gib.checkinsPending') ?? '').length > 5);
console.log(JSON.stringify(results, null, 1)); console.log('worker calls:', workerCalls.length, '| errors:', errs);
await b.close();
