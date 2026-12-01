import { describe, expect, it } from 'vitest';
import { statedSize, withStatedSize } from '../src/beer/size.ts';
import { ouncesOf } from '../src/beer/rank.ts';

describe('sizes a menu states (real lines from the live data)', () => {
  it('reads the size in the name', () => {
    expect(statedSize('Merman IPA Coney Island, NY 5.8% 16oz', 9)).toBe('16oz');
    expect(statedSize('Cloudburst “Happy Little Clouds” Pilsner (16 OZ)', 8)).toBe('16oz');
    expect(statedSize('Guinness Stout (20 oz.), abv 4.2%', 10)).toBe('20oz');
    expect(statedSize('Stella Artois Pony 7oz', 5)).toBe('7oz');
    expect(statedSize('Taj Mahal Lager / 24 oz (ABV 4.7)', 13)).toBe('24oz');
    expect(statedSize('Mythos 330ml', 4)).toBe('330ml');
    expect(statedSize('Domestic Pint', 6)).toBe('pint');
  });
  it('reads a size written against its own price', () => {
    expect(statedSize('House Blonde', 4, 'House Blonde $4.00/16oz Blonde Ale ( 5 %)')).toBe('16oz');
    expect(statedSize('Budweiser', 7.95, 'Budweiser $7.95 / 12 oz bottle Corona')).toBe('12oz');
    expect(statedSize('Peroni Nastro Azzurro', 6, 'Peroni Nastro Azzurro $6.00/300 ml Italian lager')).toBe('300ml');
    expect(statedSize('Dos Equis Lager', 8, 'Dos Equis Lager $8.00/16 oz Draft $11.00/24 oz Draft')).toBe('16oz');
  });
  it("never takes a neighbour's size, or guesses", () => {
    expect(statedSize('Bottled Beer', 6, 'Mahou Draught (400ml) 6.50 € Bottled Beer 6.00 € Discovery SP')).toBeUndefined();
    expect(statedSize('Pacifico', 6, 'Modelo $7.00/24oz Pacifico $6.00 Mexican Lager')).toBeUndefined();
    expect(statedSize('Draft Beer', 5, 'Draft Beer $5 16oz Margarita')).toBeUndefined();
    expect(statedSize('Draft Beer', 5)).toBeUndefined();
    expect(statedSize('Domestic Pitchers', 18)).toBeUndefined();
    expect(statedSize('60oz Pitcher', 32)).toBeUndefined();
    expect(statedSize('Lager 60oz', 20)).toBeUndefined();
    expect(statedSize('Lager', 20, 'Lager $20/60oz')).toBeUndefined();
    expect(statedSize('Guinness', 8, 'Guinness $80/16oz')).toBeUndefined();
    expect(statedSize('Lager 12oz or 16oz', 6)).toBeUndefined();
    expect(statedSize('Bucket of 12oz bottles', 25)).toBeUndefined();
  });
  it('only fills in missing sizes on website beer', () => {
    const p: { item: string; price: number; source: string; size?: string } = { item: 'Lager 12oz', price: 6, source: 'website' };
    expect(withStatedSize(p)).toMatchObject({ size: '12oz' });
    expect(withStatedSize({ ...p, size: 'pint' }).size).toBe('pint');
    expect(withStatedSize({ ...p, source: 'user' }).size).toBeUndefined();
    expect(ouncesOf('300ml')).toBeCloseTo(10.14, 1);
  });
});
