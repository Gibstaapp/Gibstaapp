import { describe, expect, it } from 'vitest';
import type { BeerVenue } from '@gib/shared';
import { applyWebsiteHints, domainIsName, anyTraceOfVenue, looksLikeVenue, matchWebsites, nameKey, usableSite, type OvertureRow, type WebsiteHint } from '../src/beer/hints.ts';

const venue = (over: Partial<BeerVenue> = {}): BeerVenue => ({ id: 'osm:node/1', name: "Pete's Place", kind: 'bar', lat: 32.7, lng: -117.1, source: 'osm', ...over });
const row = (over: Partial<OvertureRow> = {}): OvertureRow => ({ id: 'ov1', name: 'Petes Place', category: 'bar', websites: ['http://www.petesplace.com/'], status: 'open', confidence: 0.9, lat: 32.7, lng: -117.1, ...over });
// 0.001 degrees of latitude is about 111 m.
const MOVED_100M = { lat: 32.7 + 0.0009 }, MOVED_300M = { lat: 32.7 + 0.0027 };

describe('names', () => {
  it('ignore punctuation, accents, "the", "&" and the kind of place', () => {
    expect(nameKey("Pete's Place")).toBe(nameKey('Petes Place'));
    expect(nameKey('The Reunion')).toBe(nameKey('The Reunion Pub'));
    expect(nameKey('Redwing Bar and Grill')).toBe(nameKey('Redwing Bar & Grill'));
    expect(nameKey('Café Ποτό')).toBe(nameKey('Cafe Ποτο'));
  });
  it('keep different places apart', () => {
    expect(nameKey('Karl Strauss Brewing')).not.toBe(nameKey('Stone Brewing'));
    expect(nameKey('The Bar')).toBe('');
  });
});

describe('usable websites', () => {
  it('takes the place\'s own site and drops tracking parameters', () => {
    expect(usableSite(['https://www.petesplace.com/?utm_source=x#top'])).toBe('https://www.petesplace.com');
  });
  it('skips social pages, delivery, ticketing and directories, then takes the next one', () => {
    expect(usableSite(['https://www.facebook.com/petes', 'https://order.toasttab.com/online/petes', 'https://local.yahoo.com/info-1', 'https://seatgeek.com/venues/x', 'https://petes.bar'])).toBe('https://petes.bar');
    expect(usableSite(['https://www.instagram.com/petes'])).toBeNull();
    expect(usableSite(null)).toBeNull();
    expect(usableSite(['not a url', 'ftp://example.com'])).toBeNull();
  });
});

describe('matching places to Overture', () => {
  it('matches the same name within 150 m', () => {
    const { hints, stats } = matchWebsites([venue()], [row(MOVED_100M)]);
    expect(stats.matched).toBe(1);
    expect(hints).toEqual([{ id: 'osm:node/1', url: 'http://www.petesplace.com', name: 'Petes Place', overtureId: 'ov1', confidence: 0.9, metres: expect.any(Number) }]);
    expect(hints[0].metres).toBeGreaterThan(80);
    expect(hints[0].metres).toBeLessThan(120);
  });
  it('does not match a namesake across town, or a different name next door', () => {
    expect(matchWebsites([venue()], [row(MOVED_300M)]).stats.noCandidate).toBe(1);
    expect(matchWebsites([venue()], [row({ name: 'Bobs Tavern Place Next Door' })]).stats.noCandidate).toBe(1);
  });
  it('does not take a magazine or directory page for the place\'s own site', () => {
    // Unrelated address and a deep link: a directory listing.
    expect(matchWebsites([venue()], [row({ websites: ['https://www.example-guide.com/listings/bars/petes'] })]).stats.noSite).toBe(1);
    expect(matchWebsites([venue()], [row({ websites: ['https://nymag.com'] })]).stats.noSite).toBe(1); // known listing site
    // The operator's own front page is fine, and a deep link on the place's own domain is fine.
    expect(matchWebsites([venue()], [row({ websites: ['https://www.barcompany-group.com'] })]).stats.matched).toBe(1);
    expect(matchWebsites([venue()], [row({ websites: ['https://petesplace.com/la-mesa/home'] })]).stats.matched).toBe(1);
    // Free site builders are the place's own site when the name is in the address.
    expect(matchWebsites([venue()], [row({ websites: ['https://petesplace.wordpress.com'] })]).stats.matched).toBe(1);
  });
  it('skips places Overture marks permanently closed, and records with no usable website', () => {
    expect(matchWebsites([venue()], [row({ status: 'permanently_closed' })]).stats.closed).toBe(1);
    expect(matchWebsites([venue()], [row({ websites: ['https://www.facebook.com/petes'] })]).stats.noSite).toBe(1);
    expect(matchWebsites([venue()], [row({ websites: null })]).stats.noSite).toBe(1);
  });
  it('skips when two different websites fit, but not when the same site is listed twice', () => {
    const two = matchWebsites([venue()], [row(), row({ id: 'ov2', websites: ['https://other-place.com'] })]);
    expect(two.stats.ambiguous).toBe(1);
    expect(two.hints).toEqual([]);
    const same = matchWebsites([venue()], [row({ confidence: 0.4 }), row({ id: 'ov2', confidence: 0.95, websites: ['https://petesplace.com/'] })]);
    expect(same.hints).toHaveLength(1);
    expect(same.hints[0].overtureId).toBe('ov2'); // the more confident record
  });
  it('a closed duplicate does not block an open record', () => {
    const { hints } = matchWebsites([venue()], [row({ id: 'old', status: 'permanently_closed', websites: ['https://old-owner.com'] }), row()]);
    expect(hints.map((h) => h.overtureId)).toEqual(['ov1']);
  });
  it('skips places whose name is only "the bar"', () => {
    const r = matchWebsites([venue({ name: 'The Bar' })], [row({ name: 'The Bar' })]);
    expect(r.stats.noName).toBe(1);
  });
});

describe('applying hints', () => {
  const hint = (over: Partial<WebsiteHint> = {}): WebsiteHint => ({ id: 'osm:node/1', url: 'http://www.petesplace.com', name: 'Petes Place', overtureId: 'ov1', metres: 5, ...over });
  it('gives a place with no website the hinted one, and says where it came from', () => {
    expect(applyWebsiteHints([venue()], [hint()])).toEqual([venue({ website: 'http://www.petesplace.com', websiteSource: 'overture' })]);
  });
  it('never replaces a website OpenStreetMap has', () => {
    expect(applyWebsiteHints([venue({ website: 'https://real.example' })], [hint()])).toEqual([]);
  });
  it('keeps a place with no hint as it is', () => {
    expect(applyWebsiteHints([venue({ id: 'osm:node/2' })], [hint()])).toEqual([]);
  });
  it('is stable when applied again', () => {
    const once = applyWebsiteHints([venue()], [hint()]);
    expect(applyWebsiteHints(once, [hint()])).toEqual([]);
  });
  it('removes a hinted website once its hint is deleted, and follows a corrected address', () => {
    const hinted = venue({ website: 'http://www.petesplace.com', websiteSource: 'overture' });
    expect(applyWebsiteHints([hinted], [])).toEqual([venue()]);
    expect(applyWebsiteHints([hinted], [hint({ url: 'https://petes.bar' })])).toEqual([{ ...hinted, website: 'https://petes.bar' }]);
  });
});

describe('a matched website must be about the place', () => {
  it('accepts a page that names it', () => {
    expect(looksLikeVenue("Pete's Place", "Welcome to Pete's Place, a neighborhood bar in La Mesa. Happy hour 4-6.")).toBe(true);
    expect(looksLikeVenue('The Reunion', '<title>The Reunion Pub - San Diego</title> Cheap drinks')).toBe(true);
    expect(looksLikeVenue('Karl Strauss Brewing', 'Karl Strauss Brewing Company: San Diego craft beer')).toBe(true);
  });
  it('rejects a page about something else', () => {
    expect(looksLikeVenue("Pete's Place", 'Acme Plumbing and Heating. Serving La Mesa since 1990.')).toBe(false);
    expect(looksLikeVenue('Deano Pub', 'Blarney Stone Pub. Live music nightly.')).toBe(false);
  });
  it('needs at least half of a longer name', () => {
    expect(looksLikeVenue('Ocean Beach Brewery Tap Room', 'Ocean Beach Brewery welcomes you')).toBe(true);
    expect(looksLikeVenue('Ocean Beach Pizza Kitchen Special', 'Ocean views, daily specials')).toBe(false);
  });
  it('never trusts a name with no distinctive word', () => {
    expect(looksLikeVenue('The Bar', 'The Bar and grill menu')).toBe(false);
  });
});

describe('domainIsName: a site whose domain carries the whole name is the place\'s own', () => {
  it.each([
    ['Kove Brewing', 'http://www.drinkkove.com', true],
    ['CAVU Brewery and Restaurant', 'http://cavubrewing.com', true],
    ['D Street Bar and Grill', 'http://dstreetgrill.com', true],
    ['Quad Ale House', 'http://quadalehouse.com', true],
    ['Yard House', 'https://www.yardhouse.com/locations/ca/carlsbad', true],
    // sites that are not the place (from the audit sample)
    ['Inzane Brewing Co.', 'http://www.wavelengthbrewco.com', false],
    ['California Keg and Liquor', 'http://www.badboysliquor.com', false],
    ['Salt & Cleaver', 'http://www.enjoysausage.com', false],
    ['Boardwalk Beer Garden', 'http://zoo.sandiegozoo.org', false],
    ['Addy\'s Jams & Caramels', 'https://www.addys.com', false],
    ['Santee Discount Liquor & Beer', 'http://cityofsantee.blogspot.com', false],
    ['Orfila Beach Side Tasting Room', 'http://www.orfila.com', false],
    // too short or too loose to trust
    ['Bar 9', 'http://bar9.com', false],
    ['The Spot', 'http://www.thespotonline.com', false],
  ])('%s at %s -> %s', (name, url, want) => { expect(domainIsName(url, name)).toBe(want); });

  it('looksLikeVenue accepts it when the page text is empty, and still rejects a wrong site', () => {
    expect(looksLikeVenue('Kove Brewing', '', 'http://www.drinkkove.com')).toBe(true);
    expect(looksLikeVenue('Inzane Brewing Co.', 'Wavelength Brewing', 'http://www.wavelengthbrewco.com')).toBe(false);
  });
});

// A real page has more text than a stub: pad the short samples with unrelated words so they count as a real page.
const FILLER = ' Reservations gift cards parking directions careers newsletter privacy policy terms contact catering events private parties weekly specials menu items seasonal ingredients locally sourced family owned since nineteen ninety open daily follow us for updates on new arrivals and community events happening around town this month.';
describe('anyTraceOfVenue: only a site with no trace of the name may delete an Overture-only place (Dec 2 diff of 42 dropped places)', () => {
  it.each([
    ['Societe Brewing Old Town', 'https://www.societebrewing.com', 'Société Brewing Company craft beer in Kearny Mesa', true],
    ['Little Miss Brewing Eastlake', 'http://www.littlemissbrewing.com', 'Little Miss Brewing taproom hours', true],
    ["Wild Wooly's Saloon", 'http://www.wildwoollys.com', 'Welcome to Wild Woolly’s Saloon', true],
    ['Bolt Brewery - Little Italy', 'https://www.boltbrewery.com', 'Bolt Brewery taproom', true],
    ['Exuberant Theatre Company', 'http://www.exubs.com', 'Skate shop deals and boards' + FILLER, false],
    ["Bing's Bar", 'http://www.liliansrsf.com', 'Lilian steakhouse reservations' + FILLER, false],
    // can't judge: nothing distinctive to look for, or a page with no real text: never deleted
    ['Bar', 'http://www.spatorreypines.com', 'Spa at Torrey Pines' + FILLER, true],
    ['SD TapRoom', 'http://www.sdtaproom.com', 'Craft beer on tap' + FILLER, true],
    ['Inzane Brewing Co.', 'http://www.wavelengthbrewco.com', '', true],
    ['Exuberant Theatre Company', 'http://www.exubs.com', 'Loading', true],
  ])('%s', (name, url, text, want) => { expect(anyTraceOfVenue(name, text, url)).toBe(want); });
});

import { closedForGoodPhrase } from '../src/beer/site-links.ts';
describe('closedForGoodPhrase gives the sentence the log shows', () => {
  it('finds it', () => { expect(closedForGoodPhrase('Bar Vacilando has closed its doors. Thank you.')).toMatch(/closed its doors/); });
  it('is null for a notice about another branch', () => { expect(closedForGoodPhrase('Our Pacific Beach location is permanently closed. Visit us downtown.')).toBeNull(); });
});
