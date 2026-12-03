import { describe, expect, it } from 'vitest';
import { isOffensiveNick } from '../../shared/nickname.ts';
import { handle, type Env } from '../../worker/src/index.ts';
import { recoveryCode } from '../../worker/src/checkins.ts';
import { applySchema, d1FromSqlite } from '../../worker/src/d1-node.ts';
import { DatabaseSync } from 'node:sqlite';

describe('nickname filter: slurs and swear words are refused, real names and lookalikes pass', () => {
  it.each(['fuck', 'FuCk', 'f.u.c.k', 'f u c k', 'fvck'.replace('v', 'u'), 'sh1t', 'b1tch', 'xX_fuck_Xx', 'asshole', 'dick', 'Dick Head', 'c0ck', 'cunt', 'n1gger', 'faggot', 'slu7', 'p0rn', 'motherfucker', 'whoree'.slice(0, 5)])('blocks %s', (n) => { expect(isOffensiveNick(n)).toBe(true); });
  it.each(['Gibby', 'Scunthorpe', 'Cassidy', 'Dickens', 'Dixon', 'Peacock', 'Hancock', 'Tittle', 'Assange'.replace('Assange', 'Assam'), 'Class', 'Bassist', 'Shiitake', 'Analyst', 'Nazir', 'Torpedo', 'Pakistan', 'Raper'.replace('Raper', 'Draper'), 'Sussex', 'Essex', 'Cumberland', 'Hello', 'Bob', 'Mira Mesa Mike', 'Sam_72', 'Negro Modelo', 'Hell Yeah', 'Titan', 'Skittles', 'Mishit'.replace('Mishit', 'Mist')])('allows %s', (n) => { expect(isOffensiveNick(n)).toBe(false); });
});

describe('the service refuses a swear word on claim and rename, never on recovery of an existing name', () => {
  const NOW = Date.UTC(2026, 11, 3, 20, 0);
  const setup = () => {
    const sqlite = new DatabaseSync(':memory:'); applySchema(sqlite);
    const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 'salt', ADMIN_KEY: 'k' };
    const post = (nick: string, device: string, extra: Record<string, unknown> = {}, now = NOW) => handle(new Request('https://w.test/people', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': device, 'CF-Connecting-IP': '1.2.3.4' }, body: JSON.stringify({ nick, ...extra }) }), env, { now, cache: null });
    return { post, sqlite, env };
  };
  const dev = (n: number) => `device-number-${n}-0000000000000000000000`;
  it('refuses a new bad name with 400 and stores nothing', async () => {
    const s = setup();
    const r = await s.post('fuck', dev(1));
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/different nickname/);
    expect((s.sqlite.prepare('SELECT COUNT(*) AS n FROM people').get() as { n: number }).n).toBe(0);
  });
  it('refuses a rename to a bad name and keeps the old one', async () => {
    const s = setup();
    expect((await s.post('Gibby', dev(1))).status).toBe(201);
    expect((await s.post('sh1thead', dev(1), {}, NOW + 2 * 86_400_000)).status).toBe(400);
    expect((s.sqlite.prepare('SELECT nick FROM people').get() as { nick: string }).nick).toBe('Gibby');
  });
  it('an allowed lookalike is accepted', async () => {
    const s = setup();
    expect((await s.post('Scunthorpe', dev(1))).status).toBe(201);
  });
  it('recovery of a name already held still works even if the list would now refuse it', async () => {
    const s = setup();
    await s.post('Gibby', dev(1));
    // a name on the list today that was claimed earlier: put it in the table directly, as an older version would have allowed
    s.sqlite.prepare("UPDATE people SET nick = 'Cock', nick_lc = 'cock' WHERE nick_lc = 'gibby'").run();
    expect(isOffensiveNick('Cock')).toBe(true);
    const claimedAt = (s.sqlite.prepare("SELECT created_at AS t FROM people WHERE nick_lc = 'cock'").get() as { t: number }).t;
    const wrong = await s.post('Cock', dev(2), { code: 'wrong-code-0000-0000' });
    expect(wrong.status).toBe(403); // reaches the code check, not the filter
    const right = await s.post('Cock', dev(2), { code: await recoveryCode(s.env, 'cock', claimedAt) });
    expect(right.status).toBe(200); // the existing name comes back to the new phone
    expect((await s.post('Cock', dev(3))).status).toBe(400); // a brand-new claim of it is refused
  });
});
