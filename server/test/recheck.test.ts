import { describe, expect, it } from 'vitest';
import { AWAY_MS, returnWatcher } from '../../web/src/recheck.ts';

describe('recheck on return', () => {
  const setup = () => { let t = 0, n = 0; const seen = returnWatcher(() => n++, () => t); return { seen, wait: (ms: number) => { t += ms; }, count: () => n }; };
  it('only after being away a while, once', () => {
    const w = setup();
    w.seen(false); expect(w.count()).toBe(0);
    w.seen(true); w.wait(60_000); w.seen(false); expect(w.count()).toBe(0);
    w.seen(true); w.wait(AWAY_MS); w.seen(false); expect(w.count()).toBe(1);
    w.seen(false); expect(w.count()).toBe(1);
  });
  it('counts from when it was first hidden', () => {
    const w = setup();
    w.seen(true); w.wait(AWAY_MS - 1000); w.seen(true); w.wait(2000); w.seen(false);
    expect(w.count()).toBe(1);
  });
});
