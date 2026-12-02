import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { readSite, safeWebsite, type FetchLike } from '../src/beer/site-fetch.ts';

const FIXTURES = new URL('./fixtures/', import.meta.url);
const pages = JSON.parse(readFileSync(new URL('sites.json', FIXTURES), 'utf8')) as Record<string, { status: number; type: string; body: string }>;
const golden = JSON.parse(readFileSync(new URL('sites.expected.json', FIXTURES), 'utf8')) as { prices: { venueId: string }[]; happyHours: { venueId: string }[] };

const SITES: { id: string; name: string; website: string }[] = [
  { id: 'osm:node/9001', name: "Earl's on the Ave", website: 'https://www.earlsontheave.com/' },
  { id: 'osm:node/9002', name: 'Hillcrest Brewing Company', website: 'https://hillcrestbrewingcompany.com/' },
  { id: 'osm:node/9003', name: 'Redwing Bar and Grill', website: 'http://www.redwingbar.com' },
  { id: 'osm:node/9004', name: 'Double Deuce', website: 'https://doubledeucesd.com/' },
];
const venue = (s: { id: string; name: string; website: string }, over: Partial<BeerVenue> = {}): BeerVenue => ({ ...s, kind: 'bar', lat: 32.8, lng: -117.2, source: 'osm', ...over });

// The fixtures are keyed by the address as the crawler asked for it; the reader asks for the normalised form (a trailing slash).
const byHref = new Map(Object.entries(pages).map(([k, v]) => [new URL(k).href, v]));
const served: string[] = [];
const fromFixtures: FetchLike = async (url) => {
  served.push(url);
  const hit = byHref.get(new URL(url).href);
  if (!hit) return new Response('', { status: 404, headers: { 'content-type': 'text/html' } });
  return new Response(hit.body, { status: hit.status, headers: { 'content-type': hit.type } });
};
const norm = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'reportedAt' ? 'NOW' : v)));

describe('reading one site with nothing but fetch (what the Worker does)', () => {
  it('gets exactly what the daily crawl gets from the same pages', async () => {
    for (const s of SITES) {
      const r = await readSite(venue(s), fromFixtures);
      expect(r.status).toBe('ok');
      expect(norm(r.prices), s.name).toEqual(golden.prices.filter((p) => p.venueId === s.id));
      expect(norm(r.happyHours), s.name).toEqual(golden.happyHours.filter((h) => h.venueId === s.id));
    }
  });

  it("Earl's on the Ave: real prices in a handful of requests", async () => {
    served.length = 0;
    const r = await readSite(venue(SITES[0]), fromFixtures);
    expect(r.prices.filter((p) => p.category !== 'food').length).toBeGreaterThanOrEqual(15);
    expect(r.happyHours).toEqual([]); // "host a party or happy hour get-together at Earls? ... Open 1pm-12am" is a party-hire line and the opening hours, not a happy hour
    expect(served.length).toBeLessThanOrEqual(10);
  });

  it('only fetches pages of the place\'s own site', async () => {
    served.length = 0;
    await readSite(venue(SITES[0]), fromFixtures);
    expect(new Set(served.map((u) => new URL(u).hostname.replace(/^www\./, '')))).toEqual(new Set(['earlsontheave.com']));
  });

  it('reports a site that does not answer, and one that turns visitors away', async () => {
    expect((await readSite(venue(SITES[0]), async () => { throw new Error('offline'); })).status).toBe('unreachable');
    expect((await readSite(venue(SITES[0]), async () => new Response('no', { status: 403, headers: { 'content-type': 'text/html' } }))).status).toBe('refused');
    expect((await readSite(venue(SITES[0]), async () => new Response('slow', { status: 429, headers: { 'content-type': 'text/html' } }))).status).toBe('refused');
  });

  it('a site that pushes back once (a burst tripping its rate limit) is asked again and read', async () => {
    for (const status of [403, 429, 503]) {
      let calls = 0;
      const flaky: FetchLike = async (url) => {
        calls++;
        if (calls === 1) return new Response('slow down', { status, headers: { 'content-type': 'text/html' } });
        return fromFixtures(url);
      };
      const r = await readSite(venue(SITES[0]), flaky, { retryMs: 0 });
      expect(r.status, `after a ${status}`).toBe('ok');
      expect(r.prices.length).toBeGreaterThan(0);
    }
  });

  it('a site that keeps refusing is asked once more, then left alone (no bot-check is worked around)', async () => {
    let calls = 0;
    const r = await readSite(venue(SITES[0]), async () => { calls++; return new Response('Access denied', { status: 403, headers: { 'content-type': 'text/html' } }); }, { retryMs: 0 });
    expect(r.status).toBe('refused');
    expect(calls).toBe(2); // the homepage twice, nothing else
    const unavailable = await readSite(venue(SITES[0]), async () => new Response('down', { status: 503, headers: { 'content-type': 'text/html' } }), { retryMs: 0 });
    expect(unavailable.status).toBe('unreachable'); // a 503 is a site that is down, not one that refuses us
  });

  it('gives up on a page that takes too long', async () => {
    const hang: FetchLike = (_url, init) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    const t0 = Date.now();
    const r = await readSite(venue(SITES[0]), hang, { pageMs: 50 });
    expect(r.status).toBe('unreachable');
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('a page that is huge is cut off, not read whole', async () => {
    const big = '<html><body>' + 'Happy hour 3-6 $5 drafts. '.repeat(100_000) + '</body></html>';
    const r = await readSite(venue(SITES[0]), async () => new Response(big, { status: 200, headers: { 'content-type': 'text/html' } }), { maxBytes: 20_000, maxPages: 1 });
    expect(r.status).toBe('ok');
    expect(r.pagesRead).toBe(1);
  });

  it('an ordering site that turns visitors away is reported as refused, not read', async () => {
    const r = await readSite(venue(SITES[0], { website: 'https://order.toasttab.com/online/earls' }), async () => new Response('Access denied', { status: 403, headers: { 'content-type': 'text/html' } }));
    expect(r.status).toBe('refused');
    expect(r.prices).toEqual([]);
  });

  it('skips social pages and ordering sites, and addresses that are not real websites', async () => {
    for (const website of ['https://www.facebook.com/earls', 'https://www.instagram.com/earls', 'file:///etc/passwd', 'http://localhost:8787/', 'http://192.168.1.5/menu', 'http://[::1]/', 'https://user:pw@earlsontheave.com/', 'https://earlsontheave.com:8443/', 'not a url']) {
      expect((await readSite(venue(SITES[0], { website }), fromFixtures)).status, website).toBe('skipped');
    }
  });

  it('a matched website that does not name the place is not trusted', async () => {
    const r = await readSite(venue(SITES[0], { name: 'Totally Different Pub', websiteSource: 'overture' }), fromFixtures);
    expect(r.status).toBe('wrong-site');
    expect(r.prices).toEqual([]);
  });

  it('says so when a page is built by JavaScript or links a PDF menu', async () => {
    const spa = '<html><body><div id="root"></div>' + '<script>' + 'x'.repeat(30_000) + '</script></body></html>';
    expect((await readSite(venue(SITES[0]), async () => new Response(spa, { status: 200, headers: { 'content-type': 'text/html' } }))).needsBrowser).toBe(true);
    const pdf = '<html><body>Welcome. <a href="/drinks-menu.pdf">Drink menu</a></body></html>';
    expect((await readSite(venue(SITES[0]), async () => new Response(pdf, { status: 200, headers: { 'content-type': 'text/html' } }))).needsBrowser).toBe(true);
  });

  it('returns the hours a site publishes in its own markup, and none when it gives none', async () => {
    const page = (extra: string) => `<html><head>${extra}</head><body>Welcome to Earl's on the Ave. ${'Cold beer. '.repeat(30)}</body></html>`;
    const withHours = page('<script type="application/ld+json">{"@type":"BarOrPub","openingHours":"Mo-Su 11:00-02:00"}</script>');
    const r = await readSite(venue(SITES[0]), async () => new Response(withHours, { status: 200, headers: { 'content-type': 'text/html' } }));
    expect(r.openingHours).toBe('Mo 11:00-02:00; Tu 11:00-02:00; We 11:00-02:00; Th 11:00-02:00; Fr 11:00-02:00; Sa 11:00-02:00; Su 11:00-02:00');
    const none = await readSite(venue(SITES[0]), async () => new Response(page(''), { status: 200, headers: { 'content-type': 'text/html' } }));
    expect(none.openingHours).toBeUndefined();
  });

  it('a place that says it closed for good is reported closed', async () => {
    const r = await readSite(venue(SITES[0]), async () => new Response('<html><body>Thank you for 20 amazing years. We have closed our doors.</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    expect(r.status).toBe('closed');
  });
});

describe('which addresses may be fetched', () => {
  it('real web addresses only', () => {
    expect(safeWebsite('https://www.earlsontheave.com/menu')?.hostname).toBe('www.earlsontheave.com');
    expect(safeWebsite('http://redwingbar.com')?.hostname).toBe('redwingbar.com');
    expect(safeWebsite('https://10.0.0.1/')).toBeNull();
    expect(safeWebsite('https://printer.local/')).toBeNull();
    expect(safeWebsite('https://intranet/')).toBeNull();
    expect(safeWebsite('ftp://example.com/')).toBeNull();
  });
});
