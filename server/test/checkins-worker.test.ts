import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { handle, type Env } from '../../worker/src/index.ts';
import { applySchema, d1FromSqlite } from '../../worker/src/d1-node.ts';
import { CHECKIN_LIMITS, checkNick, purgeCheckins } from '../../worker/src/checkins.ts';

function makeEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySchema(sqlite);
  const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 'test-salt' };
  return { env, sqlite };
}
const NOW = Date.UTC(2026, 11, 2, 20, 0);
const DAY = 86_400_000;
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const dev = (i = 1) => `device-${String(i).padStart(16, '0')}`;
const CFG = { venueId: 'seed:chicagofiregrill', name: 'Chicago Fire Grill', kind: 'restaurant', vlat: 32.8714, vlng: -117.2143 };
const at = (o: Record<string, unknown> = {}) => ({ ...CFG, lat: 32.8715, lng: -117.2144, day: dayOf(NOW), ...o });
const post = (path: string, body: unknown, o: { device?: string; ip?: string } = {}) => new Request(`https://w.test${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': o.device ?? dev(), 'CF-Connecting-IP': o.ip ?? '1.2.3.4' }, body: JSON.stringify(body),
});
const get = (path: string) => new Request(`https://w.test${path}`);
const json = async (r: Response) => (await r.json()) as any;
const send = (req: Request, env: Env, now = NOW) => handle(req, env, { now, cache: null });

async function person(env: Env, nick: string, device = dev(), ip = '1.2.3.4', now = NOW) {
  const r = await send(post('/people', { nick }, { device, ip }), env, now);
  expect(r.status, nick).toBeLessThan(300);
}

describe('nicknames', () => {
  it('accepts plain names and refuses links, symbols, reserved words and the wrong length', () => {
    for (const ok of ['Gibby', 'Dan the Man', "O'Brien", 'beer_lover-9', 'Zoë']) expect(checkNick(ok).ok, ok).toBe(true);
    for (const bad of ['', 'G', 'x'.repeat(21), 'http://x.co', 'a@b.c', 'bad<script>', 'admin', 'Gibstaapp', '  ', '.dot']) expect(checkNick(bad).ok, bad).toBe(false);
  });

  it('claims a name, keeps it case-insensitively unique, and lets the same phone re-claim it', async () => {
    const { env } = makeEnv();
    expect((await send(post('/people', { nick: 'Gibby' }, { device: dev(1) }), env)).status).toBe(201);
    expect((await send(post('/people', { nick: 'gibby' }, { device: dev(2) }), env)).status).toBe(409);
    const again = await send(post('/people', { nick: 'GIBBY' }, { device: dev(1) }), env);
    expect(again.status).toBe(200);
    expect((await json(again)).nick).toBe('GIBBY');
  });

  it('lets a phone change its name once a day, and frees the old one', async () => {
    const { env } = makeEnv();
    await person(env, 'Gibby', dev(1));
    expect((await send(post('/people', { nick: 'Gibby2' }, { device: dev(1) }), env)).status).toBe(200);
    expect((await send(post('/people', { nick: 'Gibby3' }, { device: dev(1) }), env)).status).toBe(429);
    expect((await send(post('/people', { nick: 'Gibby3' }, { device: dev(1) }), env, NOW + DAY + 1000)).status).toBe(200);
    expect((await send(post('/people', { nick: 'Gibby' }, { device: dev(2) }), env, NOW + DAY + 1000)).status).toBe(201); // released
  });

  it('caps new names from one network address per day', async () => {
    const { env } = makeEnv();
    for (let i = 1; i <= 20; i++) await person(env, `Person ${i}`, dev(i), '9.9.9.9');
    expect((await send(post('/people', { nick: 'One too many' }, { device: dev(99), ip: '9.9.9.9' }), env)).status).toBe(429);
  });

  it('needs the device id header', async () => {
    const { env } = makeEnv();
    const r = await send(new Request('https://w.test/people', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"nick":"Gibby"}' }), env);
    expect(r.status).toBe(400);
  });
});

describe('recovery after clearing the phone', () => {
  const code = async (env: Env, nick: string, device = dev(1)) => (await json(await send(post('/people', { nick }, { device }), env))).code as string;

  it('gives a code when a name is claimed, and the same code again later', async () => {
    const { env } = makeEnv();
    const c1 = await code(env, 'Gibby');
    expect(c1).toMatch(/^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
    expect(await code(env, 'gibby')).toBe(c1);
  });

  it('a former owner code does not work once someone else holds the name', async () => {
    const { env } = makeEnv();
    const old = await code(env, 'Gibby', dev(1));
    expect((await send(post('/people', { nick: 'Gibby2' }, { device: dev(1) }), env)).status).toBe(200); // renamed away: "Gibby" is free
    expect((await send(post('/people', { nick: 'Gibby' }, { device: dev(2) }), env, NOW + 1000)).status).toBe(201);
    await send(post('/checkins', at(), { device: dev(2) }), env, NOW + 2000);
    const steal = await send(post('/people', { nick: 'Gibby', code: old }, { device: dev(3) }), env, NOW + 3000);
    expect(steal.status).toBe(403);
    expect((await json(await send(get('/checkins/person?nick=Gibby'), env))).visits).toBe(1); // Andy's history stayed put
  });

  it('the owner code keeps working after a rename, a restart of the app and a recovery', async () => {
    const { env } = makeEnv();
    const first = await code(env, 'Gibby', dev(1));
    expect(await code(env, 'Gibby', dev(1))).toBe(first);
    const second = await code(env, 'Gibby2', dev(1));
    expect(second).not.toBe(first);
    const back = await send(post('/people', { nick: 'Gibby2', code: second }, { device: dev(2) }), env);
    expect(back.status).toBe(200);
    expect((await json(back)).code).toBe(second);
  });

  it('moves the name and its history to a new phone with the right code, and the old phone loses it', async () => {
    const { env } = makeEnv();
    const c = await code(env, 'Gibby', dev(1));
    for (let d = 0; d < 3; d++) await send(post('/checkins', at({ day: dayOf(NOW + d * DAY) }), { device: dev(1) }), env, NOW + d * DAY);
    // site data cleared: a new device id asks for the same name
    expect((await send(post('/people', { nick: 'Gibby' }, { device: dev(2) }), env)).status).toBe(409);
    expect((await send(post('/people', { nick: 'Gibby', code: '0000-0000-0000-0000' }, { device: dev(2) }), env)).status).toBe(403);
    const ok = await send(post('/people', { nick: 'Gibby', code: c }, { device: dev(2) }), env);
    expect(ok.status).toBe(200);
    const stats = await json(await send(get('/checkins/person?nick=Gibby'), env));
    expect(stats).toMatchObject({ nick: 'Gibby', visits: 3, places: 1 });
    // the new phone can check in as Gibby; the old one is now nobody
    expect((await send(post('/checkins', at({ venueId: 'osm:node/9', name: 'Other' }), { device: dev(2) }), env, NOW + 1000)).status).toBe(201);
    expect((await send(post('/checkins', at({ venueId: 'osm:node/10', name: 'Other2' }), { device: dev(1) }), env, NOW + 2000)).status).toBe(403);
    // and "first here" stays with Gibby
    expect((await json(await send(get('/checkins/place?venue=seed:chicagofiregrill'), env))).first.nick).toBe('Gibby');
  });

  it('a name picked after clearing is replaced by the recovered one, keeping the check-ins made since', async () => {
    const { env } = makeEnv();
    const c = await code(env, 'Gibby', dev(1));
    await send(post('/checkins', at(), { device: dev(1) }), env);
    await person(env, 'Temp', dev(2), '5.5.5.5');
    await send(post('/checkins', at({ venueId: 'osm:node/9', name: 'Other' }), { device: dev(2), ip: '5.5.5.5' }), env, NOW + 1000);
    expect((await send(post('/people', { nick: 'Gibby', code: c }, { device: dev(2), ip: '5.5.5.5' }), env)).status).toBe(200);
    expect(await json(await send(get('/checkins/person?nick=Gibby'), env))).toMatchObject({ visits: 2, places: 2 });
    expect((await send(get('/checkins/person?nick=Temp'), env)).status).toBe(404);
  });
});

describe('check-ins', () => {
  it('needs a nickname first', async () => {
    const { env } = makeEnv();
    const r = await send(post('/checkins', at()), env);
    expect(r.status).toBe(403);
    expect((await json(r)).needNick).toBe(true);
  });

  it('the first person at a place is remembered, and says so only to them', async () => {
    const { env } = makeEnv();
    await person(env, 'Gibby', dev(1)); await person(env, 'Andy', dev(2), '5.5.5.5');
    const a = await json(await send(post('/checkins', at()), env));
    expect(a).toMatchObject({ nick: 'Gibby', added: true, first: true, visits: 1 });
    const b = await json(await send(post('/checkins', at(), { device: dev(2), ip: '5.5.5.5' }), env, NOW + 1000));
    expect(b).toMatchObject({ nick: 'Andy', added: true, first: false, visits: 1 });
    const stats = await json(await send(get('/checkins/place?venue=seed:chicagofiregrill'), env));
    expect(stats.first).toEqual({ nick: 'Gibby', day: dayOf(NOW) });
    expect(stats.total).toBe(2);
  });

  it('counts one check-in per place per day, and a retry changes nothing', async () => {
    const { env } = makeEnv();
    await person(env, 'Gibby');
    await send(post('/checkins', at()), env);
    const again = await json(await send(post('/checkins', at()), env, NOW + 5000));
    expect(again).toMatchObject({ added: false, visits: 1, first: true });
  });

  it('lists the most frequent visitors ("Gibby has been here 10 times")', async () => {
    const { env } = makeEnv();
    await person(env, 'Gibby', dev(1)); await person(env, 'Andy', dev(2), '5.5.5.5');
    for (let d = 0; d < 10; d++) await send(post('/checkins', at({ day: dayOf(NOW + d * DAY) }), { device: dev(1) }), env, NOW + d * DAY);
    for (let d = 0; d < 3; d++) await send(post('/checkins', at({ day: dayOf(NOW + d * DAY) }), { device: dev(2), ip: '5.5.5.5' }), env, NOW + d * DAY + 1000);
    const stats = await json(await send(get('/checkins/place?venue=seed:chicagofiregrill'), env));
    expect(stats.top).toEqual([{ nick: 'Gibby', visits: 10 }, { nick: 'Andy', visits: 3 }]);
  });

  it('summarizes a person ("Gibby has been to 100 places")', async () => {
    const { env } = makeEnv();
    await person(env, 'Gibby');
    for (let p = 0; p < 12; p++) await send(post('/checkins', at({ venueId: `osm:node/${100 + p}`, name: `Bar ${p}`, kind: 'bar' }), { ip: `7.7.7.${p}` }), env, NOW + p * 900_000);
    const out = await json(await send(get('/checkins/person?nick=gibby'), env));
    expect(out).toMatchObject({ nick: 'Gibby', places: 12, visits: 12, since: dayOf(NOW) });
    expect(out.top.length).toBe(CHECKIN_LIMITS.topPlaces);
    expect((await send(get('/checkins/person?nick=Nobody'), env)).status).toBe(404);
  });

  it('refuses a phone that is not at the place, a wrong day, a bad kind, and fake coordinates', async () => {
    const { env } = makeEnv();
    await person(env, 'Gibby');
    expect((await send(post('/checkins', at({ lat: 32.9, lng: -117.2 })), env)).status).toBe(400);
    expect((await send(post('/checkins', at({ day: dayOf(NOW - 5 * DAY) })), env)).status).toBe(400);
    expect((await send(post('/checkins', at({ kind: 'dispensary' })), env)).status).toBe(400);
    expect((await send(post('/checkins', at({ lat: 'x' })), env)).status).toBe(400);
    expect((await send(post('/checkins', at({ venueId: '<b>' })), env)).status).toBe(400);
  });

  it('limits check-ins per phone per hour and per day', async () => {
    const { env } = makeEnv();
    await person(env, 'Gibby');
    let last = 0;
    for (let i = 0; i < CHECKIN_LIMITS.deviceHour + 1; i++) last = (await send(post('/checkins', at({ venueId: `osm:node/${i + 500}`, name: `B${i}` })), env, NOW + i)).status;
    expect(last).toBe(429);
  });

  it('never stores the device id or address, only salted hashes', async () => {
    const { env, sqlite } = makeEnv();
    await person(env, 'Gibby');
    await send(post('/checkins', at()), env);
    const dump = JSON.stringify([sqlite.prepare('SELECT * FROM people').all(), sqlite.prepare('SELECT * FROM checkins').all()]);
    expect(dump).not.toContain(dev());
    expect(dump).not.toContain('1.2.3.4');
  });

  it('releases a nickname that never checked in after 30 days, keeps one that did', async () => {
    const { env, sqlite } = makeEnv();
    await person(env, 'Lurker', dev(1)); await person(env, 'Gibby', dev(2), '5.5.5.5');
    await send(post('/checkins', at(), { device: dev(2), ip: '5.5.5.5' }), env);
    await purgeCheckins(env, NOW + 40 * DAY);
    expect((sqlite.prepare('SELECT nick FROM people').all() as any[]).map((r) => r.nick)).toEqual(['Gibby']);
  });
});
