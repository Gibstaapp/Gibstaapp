import { describe, expect, it } from 'vitest';
import { extractHappyHour, findTimedBlocks } from '../src/beer/extract.ts';
import { readDocs } from '../src/beer/site-docs.ts';

// Real text from a Del Mar pub's menu page: the happy-hour section never says "happy hour", only the days and the time.
const MENU = `Sweets Hawaiian Donuts (VEG) $14.00 Cinnamon Ube Malasadas, Tahitian Vanilla Bean Gelato
Monday through Friday | 4-6PM | Unavailable for takeout, on holidays and during specials events
Drinks
Calidad Mexican Lager $7.00
Select Glasses of Wine $7.00
Valdo Prosecco | Bonterra Rosé | Drylands Sauvignon Blanc
Food
Flat Top Burger $8.00 Aged Chuck Blend, New School American Cheese, Pickles
Half Caesar Salad $8.00`;

const SPECIALS = `Specials Not valid on holidays or special events. Monday Happy Hour | Food & Drink Specials 04:00 PM-06:00 PM Tuesday Happy Hour | Food & Drink Specials 04:00 PM-06:00 PM Wednesday Happy Hour | Food & Drink Specials 04:00 PM-06:00 PM Thursday Happy Hour | Food & Drink Specials 04:00 PM-06:00 PM Friday Happy Hour | Food & Drink Specials 04:00 PM-06:00 PM Sundays Brunch with a View 09:00 AM-01:00 PM`;

describe('a section headed only by days and a time is a happy hour', () => {
  it('is found with its days and time', () => {
    const [b] = findTimedBlocks(MENU);
    expect(b.days).toEqual([1, 2, 3, 4, 5]);
    expect([b.start, b.end]).toEqual(['16:00', '18:00']);
  });

  it("its beer is a happy-hour price for those days, not a regular price", () => {
    const r = readDocs({ id: 'v1' }, [{ url: 'https://x.test/menu', text: MENU, menu: true }], { eur: false, deep: false, now: '2026-12-01T00:00:00Z' });
    const lager = r.prices.filter((p) => /calidad/i.test(p.item));
    expect(lager.length).toBeGreaterThan(0);
    for (const p of lager) { expect(p.kind).toBe('happy_hour'); expect(p.days).toEqual([1, 2, 3, 4, 5]); expect(p.start).toBe('16:00'); }
    expect(r.happyHours.some((h) => h.days.join() === '1,2,3,4,5' && h.start === '16:00' && h.end === '18:00')).toBe(true);
  });

  it('opening hours are not mistaken for one', () => {
    expect(findTimedBlocks('Hours Monday - Friday 11am-10pm Beer $6 drafts and drinks')).toEqual([]);
    expect(findTimedBlocks('Kitchen Monday through Friday 4-6PM Drinks beer $6')).toEqual([]);
  });
});

describe('days of a happy hour', () => {
  it('"Monday Happy Hour 4-6PM  Tuesday Happy Hour 4-6PM ..." is one window, Monday to Friday, not the next heading\'s day', () => {
    const w = extractHappyHour(SPECIALS).windows;
    expect(w.map((x) => [x.days, x.start, x.end])).toEqual([[[1, 2, 3, 4, 5], '16:00', '18:00']]);
  });

  it('keeps reading days written before or after the time', () => {
    expect(extractHappyHour('Happy Hour Mon-Fri 3-6pm $5 drafts').windows[0].days).toEqual([1, 2, 3, 4, 5]);
    expect(extractHappyHour('Happy Hour 3-6pm Mon-Fri $5 drafts').windows[0].days).toEqual([1, 2, 3, 4, 5]);
    expect(extractHappyHour('Happy Hour 3-6pm daily').windows[0].days).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
