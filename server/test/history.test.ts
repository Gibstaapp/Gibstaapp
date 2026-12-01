import { describe, expect, it } from 'vitest';
import { visitCaption, visitHistory, type VisitLog } from '@gib/shared';

const log: VisitLog = {
  b: { id: 'b', name: 'The Pub', side: 'beer', days: ['2026-11-20', '2026-11-01'] },
  w: { id: 'w', name: 'Green Shop', side: 'weed', days: ['2026-11-20'] },
};

describe('visit history', () => {
  it('lists every check-in newest first, counted per place', () => {
    expect(visitHistory(log).map((v) => [v.day, v.id, v.nth])).toEqual([['2026-11-20', 'b', 2], ['2026-11-20', 'w', 1], ['2026-11-01', 'b', 1]]);
    expect(visitHistory(log, 'weed')[0].id).toBe('w');
    expect(visitHistory({})).toEqual([]);
  });
  it('gives the same visit the same joke every time', () => {
    for (const v of visitHistory(log)) {
      expect(visitCaption(v)).toBeTruthy();
      expect(visitCaption({ ...v })).toBe(visitCaption(v));
    }
  });
});
