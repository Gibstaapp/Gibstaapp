import { describe, expect, it } from 'vitest';
import { capKeepingStores } from '../src/pricing/engine.ts';

const item = (store: string, n: number) => ({ store: { id: store }, n });

describe('capKeepingStores', () => {
  it('keeps every shop in the list when cheap shops would fill every slot', () => {
    // 3 cheap shops with 100 items each, then a pricier shop (the March and Ash case)
    const ranked = [
      ...Array.from({ length: 100 }, (_, i) => item('a', i)),
      ...Array.from({ length: 100 }, (_, i) => item('b', i)),
      ...Array.from({ length: 100 }, (_, i) => item('c', i)),
      ...Array.from({ length: 10 }, (_, i) => item('pricey', i)),
    ];
    const out = capKeepingStores(ranked, 200);
    expect(out).toHaveLength(200);
    expect(new Set(out.map((i) => i.store.id))).toEqual(new Set(['a', 'b', 'c', 'pricey']));
    expect(out.filter((i) => i.store.id === 'pricey')).toHaveLength(3);
  });

  it('keeps the cheapest-first order', () => {
    const ranked = [item('a', 0), item('a', 1), item('b', 0), item('a', 2), item('b', 1), item('c', 0)];
    const out = capKeepingStores(ranked, 5);
    expect(out.map((i) => `${i.store.id}${i.n}`)).toEqual(['a0', 'a1', 'b0', 'a2', 'b1'].slice(0, 4).concat(['c0']).sort((x, y) => ranked.findIndex((r) => `${r.store.id}${r.n}` === x) - ranked.findIndex((r) => `${r.store.id}${r.n}` === y)));
  });

  it('with more shops than slots each gets one, cheapest shops first', () => {
    const ranked = Array.from({ length: 30 }, (_, i) => item(`s${i}`, 0));
    expect(capKeepingStores(ranked, 10).map((i) => i.store.id)).toEqual(ranked.slice(0, 10).map((i) => i.store.id));
  });

  it('leaves a short list alone', () => {
    const ranked = [item('a', 0), item('b', 0)];
    expect(capKeepingStores(ranked, 200)).toBe(ranked);
  });
});
