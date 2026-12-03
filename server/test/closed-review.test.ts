import { describe, expect, it } from 'vitest';
import { closedForGood, closedForGoodPhrase } from '../src/beer/site-links.ts';

describe('a review or quote about another business is not this place closing (GMT Tavern, Dec 3)', () => {
  it('ignores a Yelp review quote about another business', () => {
    expect(closedForGood('Reviews view by Yelp Jake S.: Crazy how Le Souk closed permanently, and surprisingly the same building came back as a bar')).toBe(false);
  });
  it('ignores "how X closed" without a review marker', () => {
    expect(closedForGood('Funny how the old diner next door closed permanently last year. Come in for a pint.')).toBe(false);
  });
  it('still reads a real notice about this place', () => {
    expect(closedForGood('Thank you for ten great years. We have permanently closed.')).toBe(true);
    expect(closedForGoodPhrase('Thank you for ten great years. We have permanently closed.')).toContain('permanently closed');
  });
  it('keeps the earlier rules: another branch and "closed for good behavior"', () => {
    expect(closedForGood('Our Pacific Beach location is permanently closed.')).toBe(false);
    expect(closedForGood('He was let out early for closed for good behavior.')).toBe(false);
  });
});
