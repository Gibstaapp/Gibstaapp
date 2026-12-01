import { describe, expect, it } from 'vitest';
import { CLOSED_FOR_GOOD, closedForGood } from '../src/beer/site-links.ts';

// A wrong "closed" deletes a live place (and OpenStreetMap puts it back, and the next crawl deletes it again).
describe('closed for good: only a clear statement about this place', () => {
  it.each([
    'We have permanently closed our doors. Thank you for your support.',
    'This location is permanently closed',
    'PERMANENTLY CLOSED',
    'After 12 years we have closed our doors for good.',
    'The bar is now permanently closed for business.',
  ])('closed: %s', (t) => expect(closedForGood(t)).toBe(true));
  it.each([
    'Thank you for 10 amazing years of great beer!',
    'Thank you for many years of support',
    'Kitchen closed for good behavior',
    'Our Pacific Beach location is permanently closed. Visit our Hillcrest taproom.',
    'Our Little Italy restaurant is permanently closed, our Gaslamp bar remains open daily until 2am',
    'Visit us daily. Open 11am to 2am. Closed for private events some Mondays.',
  ])('not closed: %s', (t) => expect(closedForGood(t)).toBe(false));
  it('the exported check keeps the .test shape the crawlers use', () => {
    expect(CLOSED_FOR_GOOD.test('This location is permanently closed')).toBe(true);
    expect(CLOSED_FOR_GOOD.test('Happy hour 4-6')).toBe(false);
  });
});
