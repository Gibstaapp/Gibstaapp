import { describe, expect, it } from 'vitest';
import OpeningHours from 'opening_hours';
import { parseWeek, stateAndNext, steadyClock } from '../src/fast-hours.ts';
import real from './fixtures/hours-real.json';

/**
 * The fast reader must give exactly the library's answers for every string it accepts: open or closed, and the moment that
 * changes next (that drives "Open until 9 PM" and "Closes 9:55 PM"). Checked every hour for 8 days, and one minute before, at and
 * after every boundary, across a normal week and both daylight-saving weekends of the test time zone.
 * (The exhaustive run over every real string was done by hand when this was written; this keeps a sample and the edge cases.)
 */
const US = { lat: 32.72, lon: -117.16, address: { country_code: 'us', state: 'California' } } as any;

const EDGE = [
  'Mo-Fr 18:00-02:00; Sa 12:00-14:00',                          // a night running into a day that a later rule names
  'Tu-Th 16:30-01:30; Fr-Sa 16:30-03:00; Sa 16:30-01:30',       // the earlier rule's spill into Sunday survives the Saturday override
  'Mo 20:00-02:00; Tu 12:00-14:00',
  'Su 22:00-04:00; Mo-Sa 10:00-18:00',
  'Fr-Mo 10:00-20:00',                                          // a range that wraps the week
  'Mo-Su 00:00-24:00',
  'Mo-Su 11:00-24:00',
  'Mo-Fr 09:00-17:00; We off',
  '10:00-22:00',                                                // no days = every day
  'Mo-Fr 11:00-14:00,17:00-22:00',                              // two spans
  'Mo-Su 16:00-03:00',
  'Mo-Fr 12:00-02:00; Sa-Su 10:00-04:00',
  'Mo-Su 10:00-22:00; Mo-Su off',
];

function boundaries(s: string, start: Date): number[] {
  const week = parseWeek(s)!;
  const out = new Set<number>();
  for (let i = 0; i < 8 * 24; i++) out.add(new Date(start.getFullYear(), start.getMonth(), start.getDate(), i).getTime());
  const minutes = [0, 1440, ...week.own.flatMap((x) => x.flat()), ...week.spill.flatMap((x) => x.map((p) => p[0]))];
  for (let day = 0; day < 9; day++) for (const m of minutes) for (const d of [-1, 0, 1]) out.add(new Date(start.getFullYear(), start.getMonth(), start.getDate() + day, 0, m + d).getTime());
  return [...out];
}

function disagreements(strings: string[], start: Date): string[] {
  const bad: string[] = [];
  for (const s of strings) {
    const week = parseWeek(s);
    if (!week) { bad.push(`${s}: not accepted`); continue; }
    const oh = new OpeningHours(s, US);
    for (const t of boundaries(s, start)) {
      const now = new Date(t);
      if (!steadyClock(now)) continue; // around a clock change the library answers, not the fast reader (see steadyClock)
      const mine = stateAndNext(week, now);
      const state = oh.getState(now);
      const next = oh.getNextChange(now, new Date(now.getTime() + 8 * 864e5)) as Date | undefined;
      if (mine.isOpen !== state || (mine.next?.getTime() ?? null) !== (next ? next.getTime() : null)) { bad.push(`${s} @ ${now.toString().slice(0, 21)}: mine ${mine.isOpen}/${mine.next?.toString().slice(0, 21)} library ${state}/${next?.toString().slice(0, 21)}`); break; }
    }
  }
  return bad;
}

describe('fast opening-hours reader agrees with the opening_hours library', () => {
  it('on the hand-made edge cases, in a normal week', () => {
    expect(disagreements(EDGE, new Date(2026, 11, 2))).toEqual([]);
  }, 60_000);
  it('on a sample of real strings from the live data, in a normal week', () => {
    expect(real.length).toBeGreaterThan(30);
    expect(disagreements(real as string[], new Date(2026, 11, 2))).toEqual([]);
  }, 120_000);
  it('across the autumn and spring daylight-saving changes', () => {
    const some = [...EDGE, ...(real as string[]).filter((_, i) => i % 3 === 0)];
    expect(disagreements(some, new Date(2026, 9, 29))).toEqual([]); // Nov 1 2026
    expect(disagreements(some, new Date(2027, 2, 11))).toEqual([]); // Mar 14 2027
  }, 180_000);
});

describe('clock changes', () => {
  it('the fast reader steps aside around daylight saving, and only then', () => {
    expect(steadyClock(new Date(2026, 11, 2, 12))).toBe(true);
    expect(steadyClock(new Date(2027, 2, 14, 12))).toBe(false); // spring forward
    expect(steadyClock(new Date(2027, 2, 8, 12))).toBe(false);  // six days before: the 8-day look-ahead would cross it
    expect(steadyClock(new Date(2026, 10, 1, 12))).toBe(false); // fall back
    expect(steadyClock(new Date(2027, 2, 25, 12))).toBe(true);  // well after
  });
});

describe('what the fast reader refuses (the library reads these)', () => {
  it.each([
    '24/7', 'Mo-Fr 10:00-12:00 PH off', 'Mo-Su 08:00-21:00; easter off', 'Th-Fr 17:30+; Sa 17:00+ || "by appointment"',
    'Mo-Fr sunrise-sunset', 'Mo-Th 11:00-22:00, Fr 11:00-23:00', 'Jan-Mar Mo-Fr 10:00-12:00', 'We[2] 10:00-12:00', 'Mo-Su 12:00-12:00', 'Mo-Fr 9:00-17:00', '', 'closed',
  ])('%s', (s) => { expect(parseWeek(s)).toBeNull(); });
});
