import { describe, expect, it } from 'vitest';
import OpeningHours from 'opening_hours';
import { extractSiteHours } from '../src/beer/site-hours.ts';

const ld = (o: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(o)}</script></head><body>hi</body></html>`;
const valid = (s: string) => { new OpeningHours(s); return true; };

describe('hours a site publishes about itself', () => {
  it('reads openingHoursSpecification (days as words or schema.org urls, several days per block)', () => {
    const h = extractSiteHours(ld({
      '@type': 'BarOrPub', name: 'X',
      openingHoursSpecification: [
        { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday'], opens: '16:00', closes: '23:00' },
        { dayOfWeek: 'https://schema.org/Saturday', opens: '12:00:00', closes: '02:00' },
      ],
    }));
    expect(h).toBe('Mo 16:00-23:00; Tu 16:00-23:00; Sa 12:00-02:00');
    expect(valid(h!)).toBe(true);
  });

  it('reads openingHours strings, ranges and lists, and a graph with the venue inside', () => {
    const h = extractSiteHours(ld({ '@graph': [{ '@type': 'WebSite', name: 'x' }, { '@type': ['LocalBusiness', 'Restaurant'], openingHours: ['Mo-Th 11:00-22:00', 'Fr,Sa 11:00-24:00'] }] }));
    expect(h).toBe('Mo 11:00-22:00; Tu 11:00-22:00; We 11:00-22:00; Th 11:00-22:00; Fr 11:00-24:00; Sa 11:00-24:00');
    expect(valid(h!)).toBe(true);
  });

  it('two spans on one day stay one valid rule', () => {
    const h = extractSiteHours(ld({ '@type': 'Restaurant', openingHoursSpecification: [
      { dayOfWeek: 'Friday', opens: '11:00', closes: '14:00' }, { dayOfWeek: 'Friday', opens: '17:00', closes: '23:00' }] }));
    expect(h).toBe('Fr 11:00-14:00,17:00-23:00');
    expect(valid(h!)).toBe(true);
  });

  it('reads itemprop="openingHours" markup', () => {
    expect(extractSiteHours('<time itemprop="openingHours" datetime="Mo-Fr 11:00-14:00">Weekdays</time>')).toBe('Mo 11:00-14:00; Tu 11:00-14:00; We 11:00-14:00; Th 11:00-14:00; Fr 11:00-14:00');
  });

  it('closing at midnight is written 24:00', () => {
    expect(extractSiteHours(ld({ '@type': 'Bar', openingHours: 'Su 12:00-00:00' }))).toBe('Su 12:00-24:00');
  });

  it('gives nothing for pages without markup, free text, junk, or things that are not a venue', () => {
    expect(extractSiteHours('<html><body>Open daily 11am to 2am!</body></html>')).toBeNull();
    expect(extractSiteHours('<script type="application/ld+json">{not json</script>')).toBeNull();
    expect(extractSiteHours(ld({ '@type': 'Event', openingHours: 'Mo 10:00-11:00' }))).toBeNull();
    expect(extractSiteHours(ld({ '@type': 'Bar', openingHoursSpecification: { dayOfWeek: 'Monday', opens: '25:00', closes: '26:00' } }))).toBeNull();
  });
});
