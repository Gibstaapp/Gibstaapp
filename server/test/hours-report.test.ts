import { describe, expect, it } from 'vitest';
import { buildOpeningHours, daySpanProblem, sameEveryDay, type WeekHours } from '../../shared/hours-report.ts';
import { plausibleHours } from '../src/beer/text-hours.ts';
import { openStateDetail } from '../src/hours.ts';

const day = (open: string, close: string) => ({ open, close });
// index 0 = Sunday
const week = (o: Partial<Record<number, { open?: string; close?: string; closed?: boolean }>>, base: { open?: string; close?: string; closed?: boolean } = day('11:00', '23:00')): WeekHours =>
  Array.from({ length: 7 }, (_, i) => o[i] ?? { ...base });

describe('buildOpeningHours', () => {
  it('writes runs of days with the same hours as one range', () => {
    const w = week({ 6: day('10:00', '02:00'), 5: day('11:00', '02:00'), 0: day('10:00', '22:00') });
    expect(buildOpeningHours(w)).toEqual({ ok: true, hours: 'Mo-Th 11:00-23:00; Fr 11:00-02:00; Sa 10:00-02:00; Su 10:00-22:00' });
  });
  it('writes closed days as off', () => {
    expect(buildOpeningHours(week({ 0: { closed: true }, 1: { closed: true } }))).toEqual({ ok: true, hours: 'Mo off; Tu-Sa 11:00-23:00; Su off' });
  });
  it('same hours every day is one range', () => {
    expect(buildOpeningHours(sameEveryDay(day('12:00', '00:30')))).toEqual({ ok: true, hours: 'Mo-Su 12:00-00:30' });
    expect(buildOpeningHours(week({ 1: day('12:00', '23:00'), 2: day('12:00', '23:00') }, day('12:00', '23:00')))).toEqual({ ok: true, hours: 'Mo-Su 12:00-23:00' });
  });
  it('two neighbouring days read "Mo,Tu"', () => {
    expect(buildOpeningHours(week({ 3: { closed: true }, 4: { closed: true }, 5: { closed: true }, 6: { closed: true }, 0: { closed: true } }))).toEqual({ ok: true, hours: 'Mo,Tu 11:00-23:00; We-Su off' });
  });
  it('refuses a form that is not seven days, or has every day closed', () => {
    expect(buildOpeningHours([]).ok).toBe(false);
    expect(buildOpeningHours(null).ok).toBe(false);
    expect(buildOpeningHours(week({}, { closed: true }) ).ok).toBe(false);
  });
  it('refuses a missing or malformed time and says which day', () => {
    const r = buildOpeningHours(week({ 3: { open: '11:00' } }));
    expect(r).toEqual({ ok: false, error: 'Wednesday: enter the times, or mark it closed' });
    expect(buildOpeningHours(week({ 2: day('25:00', '01:00') })).ok).toBe(false);
    expect(buildOpeningHours(week({ 2: day('11:0', '01:00') })).ok).toBe(false);
  });
  it('an untouched (empty) form names Monday first, the form\'s first row, and says what to do', () => {
    const blank = Array.from({ length: 7 }, () => ({ open: '', close: '' }));
    expect(buildOpeningHours(blank)).toEqual({ ok: false, error: 'Monday: enter the times, or mark it closed' });
    expect(buildOpeningHours(week({ 1: { closed: true } }, { open: '', close: '' }))).toEqual({ ok: false, error: 'Tuesday: enter the times, or mark it closed' });
  });
  it('refuses times that look wrong (the same rules the website reader uses)', () => {
    expect(daySpanProblem('11:00', '11:00')).toMatch(/same/);
    expect(daySpanProblem('00:00', '23:59')).toMatch(/22 hours/);
    expect(daySpanProblem('15:00', '09:00')).toMatch(/morning/); // closes 9 AM next day: AM/PM mixed up
    expect(daySpanProblem('17:00', '07:00')).toMatch(/morning/);
    expect(daySpanProblem('11:00', '02:00')).toBeNull();
    expect(daySpanProblem('16:00', '23:30')).toBeNull();
    expect(daySpanProblem('08:00', '12:00')).toBeNull(); // exact time field: noon is noon
  });
  it('agrees with plausibleHours on the day-length rules over a grid of times', () => {
    const slots: string[] = [];
    for (let h = 0; h < 24; h++) for (const m of ['00', '30']) slots.push(`${String(h).padStart(2, '0')}:${m}`);
    for (const a of slots) for (const b of slots) {
      const text = `Mo,Tu,We,Th,Fr,Sa,Su ${a}-${b}`;
      const mine = daySpanProblem(a, b) === null;
      const theirs = plausibleHours(text);
      // the website reader also refuses a "12:00" close after a morning start (a site can mean midnight); a time field cannot
      if (b === '12:00' && a < '12:00' && !theirs) continue;
      if (a === b) continue; // the reader never sees these as hours
      expect(mine, text).toBe(theirs);
    }
  });
  it('the text it writes is understood by the open/closed code', () => {
    const hours = (buildOpeningHours(week({ 0: { closed: true }, 5: day('11:00', '02:00'), 6: day('11:00', '02:00') })) as { hours: string }).hours;
    const where = { lat: 32.7157, lng: -117.1611 };
    // Friday 7 PM: open. Sunday 3 PM: closed (off). Saturday 1 AM (Friday's late night): still open.
    expect(openStateDetail(hours, new Date(2026, 11, 4, 19, 0), where).isOpen).toBe(true);
    expect(openStateDetail(hours, new Date(2026, 11, 6, 15, 0), where).isOpen).toBe(false);
    expect(openStateDetail(hours, new Date(2026, 11, 5, 1, 0), where).isOpen).toBe(true);
  });
});
