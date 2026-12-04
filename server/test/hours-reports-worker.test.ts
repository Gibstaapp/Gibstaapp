import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { handle, purge, type Env } from '../../worker/src/index.ts';
import { HOURS_LIMITS } from '../../worker/src/hours-reports.ts';
import { applySchema, d1FromSqlite } from '../../worker/src/d1-node.ts';
import { tileId } from '../../shared/tiles.ts';

const NOW = Date.UTC(2026, 11, 4, 20, 0);
const HOUR = 3_600_000, DAY = 24 * HOUR;
const SD = { lat: 32.7157, lng: -117.1611 };
const TILE = tileId(SD.lat, SD.lng);
let n = 0;
const rid = () => `hrs:00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const dev = (i = 1) => `device-${String(i).padStart(16, '0')}`;
const WEEK = Array.from({ length: 7 }, (_, i) => (i === 0 ? { closed: true } : { open: '11:00', close: '23:00' }));

function makeEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySchema(sqlite);
  // a known place in the places table
  sqlite.prepare('INSERT INTO places (tile, json, fetched_at, venue_count) VALUES (?1, ?2, ?3, 1)').run(TILE, JSON.stringify([{ id: 'osm:node/111', name: 'Test Bar', lat: SD.lat, lng: SD.lng }, ...Array.from({ length: 80 }, (_, i) => ({ id: `osm:node/${1000 + i}`, name: 'Bar', lat: SD.lat, lng: SD.lng }))]), NOW);
  const env: Env = { DB: d1FromSqlite(sqlite), IP_SALT: 'test-salt', ADMIN_KEY: 'admin-secret-key' };
  return { env, sqlite };
}
const good = (o: Record<string, unknown> = {}) => ({ id: rid(), venueId: 'osm:node/111', ...SD, week: WEEK, ...o });
const post = (body: unknown, o: { device?: string; ip?: string } = {}) => new Request('https://w.test/hours-reports', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Device-Id': o.device ?? dev(), 'CF-Connecting-IP': o.ip ?? '1.2.3.4' },
  body: JSON.stringify(body),
});
const get = (tiles: string) => new Request(`https://w.test/hours-reports?tiles=${tiles}`);
const del = (id: string, headers: Record<string, string> = {}) => new Request(`https://w.test/hours-reports/${encodeURIComponent(id)}`, { method: 'DELETE', headers });
const json = async (r: Response) => (await r.json()) as any;
const run = (req: Request, env: Env, now = NOW) => handle(req, env, { now, cache: null });

describe('shared hours reports', () => {
  it('builds the hours itself from the weekly form and stores them with the tile', async () => {
    const { env, sqlite } = makeEnv();
    const b = good();
    const res = await run(post(b), env);
    expect(res.status).toBe(201);
    const out = await json(res);
    expect(out.token).toMatch(/^[0-9a-f]{40}$/);
    expect(out.report).toEqual({ id: b.id, venueId: 'osm:node/111', hours: 'Mo-Sa 11:00-23:00; Su off', reportedAt: new Date(NOW).toISOString() });
    const row = sqlite.prepare('SELECT * FROM hours_reports').get() as any;
    expect(row.tile).toBe(TILE);
    expect(row.expires_at).toBe(NOW + 90 * DAY);
  });

  it('refuses hours that look wrong, text from a phone, and made-up places', async () => {
    const { env, sqlite } = makeEnv();
    const bad = Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' }));
    expect((await run(post(good({ week: bad })), env)).status).toBe(400);
    expect((await run(post(good({ week: [] })), env)).status).toBe(400);
    expect((await run(post(good({ week: Array.from({ length: 7 }, () => ({ closed: true })) })), env)).status).toBe(400);
    // hours as free text are simply not read: the form is required
    expect((await run(post({ id: rid(), venueId: 'osm:node/111', ...SD, hours: 'Mo-Su 11:00-23:00' }), env)).status).toBe(400);
    expect((await run(post(good({ id: 'user:abc' })), env)).status).toBe(400);
    expect((await run(post(good({ venueId: 'osm:node/999' })), env)).status).toBe(404);
    expect((await run(post(good({ lat: 99 })), env)).status).toBe(400);
    expect((await run(new Request('https://w.test/hours-reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(good()) }), env)).status).toBe(400); // no device id
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM hours_reports').get()).toEqual({ c: 0 });
  });

  it('accepts a place whose website the Worker has read, even if the square is not in places', async () => {
    const { env, sqlite } = makeEnv();
    sqlite.prepare(`INSERT INTO site_reads (venue_id, tile, json, status, fetched_at) VALUES ('osm:node/222', ?1, '{}', 'ok', ?2)`).run(TILE, NOW);
    expect((await run(post(good({ venueId: 'osm:node/222' })), env)).status).toBe(201);
  });

  it("a square the Worker never stored (daily-data areas like San Diego) takes a well-formed id; a stored square still refuses unknown ids", async () => {
    const { env, sqlite } = makeEnv();
    sqlite.prepare("DELETE FROM places").run();
    expect((await run(post(good({ venueId: "osm:node/555" })), env)).status).toBe(201);
    expect((await run(post(good({ venueId: "not an id; DROP TABLE" })), env)).status).toBe(400);
  });

  it('a retry of the same report gives the same answer and adds nothing; another phone cannot take the id', async () => {
    const { env, sqlite } = makeEnv();
    const b = good();
    expect((await run(post(b), env)).status).toBe(201);
    const again = await run(post(b), env);
    expect(again.status).toBe(200);
    expect((await json(again)).duplicate).toBe(true);
    expect((await run(post(b, { device: dev(2) }), env)).status).toBe(409);
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM hours_reports').get()).toEqual({ c: 1 });
  });

  it('never stores the address or the device id, only salted hashes', async () => {
    const { env, sqlite } = makeEnv();
    await run(post(good(), { ip: '203.0.113.77', device: dev(9) }), env);
    const row = sqlite.prepare('SELECT * FROM hours_reports').get() as any;
    const all = JSON.stringify(row);
    expect(all).not.toContain('203.0.113.77');
    expect(all).not.toContain(dev(9));
    expect(row.device_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('limits one phone per hour, one network address per hour, and one place', async () => {
    const a = makeEnv();
    for (let i = 0; i < HOURS_LIMITS.deviceHour; i++) expect((await run(post(good()), a.env)).status).toBe(201);
    const over = await run(post(good()), a.env);
    expect(over.status).toBe(429);
    expect((await run(post(good()), a.env, NOW + HOUR + 1000)).status).toBe(201); // an hour later

    const b = makeEnv();
    for (let i = 0; i < HOURS_LIMITS.ipHour; i++) expect((await run(post(good({ venueId: `osm:node/${1000 + i}` }), { device: dev(100 + i), ip: '9.9.9.9' }), b.env)).status, String(i)).toBe(201);
    expect((await run(post(good({ venueId: 'osm:node/1070' }), { device: dev(999), ip: '9.9.9.9' }), b.env)).status).toBe(429);
  });

  it('caps the live reports one place can hold', async () => {
    const { env } = makeEnv();
    for (let i = 0; i < HOURS_LIMITS.venueActive; i++) expect((await run(post(good(), { device: dev(200 + i), ip: `5.5.${i}.1` }), env)).status, String(i)).toBe(201);
    expect((await run(post(good(), { device: dev(300), ip: '5.5.99.1' }), env)).status).toBe(429);
  });

  it('lists reports for the squares asked, newest first, and not another square', async () => {
    const { env, sqlite } = makeEnv();
    const first = good(), second = good({ week: Array.from({ length: 7 }, () => ({ open: '12:00', close: '22:00' })) });
    await run(post(first), env, NOW);
    await run(post(second), env, NOW + 1000);
    const out = await json(await run(get(TILE), env, NOW + 2000));
    expect(out.reports.map((r: any) => r.id)).toEqual([second.id, first.id]);
    expect(out.reports[0].hours).toBe('Mo-Su 12:00-22:00');
    expect(Object.keys(out.reports[0]).sort()).toEqual(['hours', 'id', 'reportedAt', 'venueId']);
    expect((await json(await run(get('1_1'), env))).reports).toEqual([]);
    expect((await run(get('nope'), env)).status).toBe(400);
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM hours_reports').get()).toEqual({ c: 2 });
  });

  it('stops listing a report after 90 days', async () => {
    const { env } = makeEnv();
    await run(post(good()), env);
    expect((await json(await run(get(TILE), env, NOW + 89 * DAY))).reports).toHaveLength(1);
    expect((await json(await run(get(TILE), env, NOW + 91 * DAY))).reports).toHaveLength(0);
  });

  it('only the reporter (token) or the admin can remove one', async () => {
    const { env } = makeEnv();
    const b = good();
    const { token } = await json(await run(post(b), env));
    expect((await run(del(b.id), env)).status).toBe(403);
    expect((await run(del(b.id, { Authorization: 'Bearer ' + 'a'.repeat(40) }), env)).status).toBe(403);
    expect((await run(del(b.id, { Authorization: `Bearer ${token}` }), env)).status).toBe(200);
    expect((await json(await run(get(TILE), env))).reports).toEqual([]);
    const c = good();
    await run(post(c), env);
    expect((await run(del(c.id, { 'X-Admin-Key': 'admin-secret-key' }), env)).status).toBe(200);
    expect((await run(del('hrs:00000000-0000-4000-8000-999999999999', { 'X-Admin-Key': 'admin-secret-key' }), env)).status).toBe(404);
    // a price-report token does not open an hours report
    expect((await run(del(c.id, { Authorization: 'Bearer ' + 'b'.repeat(40) }), env)).status).toBe(403);
  });

  it('the nightly purge removes expired and removed rows', async () => {
    const { env, sqlite } = makeEnv();
    await run(post(good()), env);
    await purge(env, NOW + 100 * DAY);
    expect(sqlite.prepare('SELECT COUNT(*) AS c FROM hours_reports').get()).toEqual({ c: 0 });
  });
});
