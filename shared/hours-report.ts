/**
 * Visitor-reported opening hours: a weekly form (per day closed, or open / close as HH:MM) is turned into OpenStreetMap
 * opening_hours text ("Mo-Fr 11:00-02:00; Sa 10:00-02:00; Su off") and checked. Pure and browser-safe: the phone builds it to show
 * it, and the Worker builds it again from the same form (never trusting text from a phone), so both agree.
 *
 * The checks follow `plausibleHours` (server/src/beer/text-hours.ts, which reads websites): no day of 22 hours or more
 * ("00:00-23:59" placeholders), open and close are never the same minute, an overnight close at 5-11 AM is refused. Wrong hours
 * (a closed place shown open) are worse than none, so a form that looks wrong is refused with a reason, never "fixed".
 * Differences on purpose: closed days are written out ("Su off"), so there is no minimum number of open days (a bar open only
 * Friday and Saturday is fine; all seven days closed is not), and a "12:00" close is not suspect because a time field is exact.
 */

/** One day of the form. `closed` wins over the times. */
export interface DayHours { closed?: boolean; open?: string; close?: string }
/** Seven entries, index 0 = Sunday ... 6 = Saturday (the same numbering as happy-hour days). */
export type WeekHours = DayHours[];

export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** OpenStreetMap day codes in the order opening_hours is written (Monday first), with the form's index (0 = Sunday). */
const WEEK_ORDER: { code: string; index: number }[] = [
  { code: 'Mo', index: 1 }, { code: 'Tu', index: 2 }, { code: 'We', index: 3 }, { code: 'Th', index: 4 },
  { code: 'Fr', index: 5 }, { code: 'Sa', index: 6 }, { code: 'Su', index: 0 },
];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const minutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);

/** Why one day's times cannot be right, or null. */
export function daySpanProblem(open: string, close: string): string | null {
  if (!HHMM_RE.test(open) || !HHMM_RE.test(close)) return 'Enter the times as hours and minutes';
  const from = minutes(open);
  let to = minutes(close);
  if (to === from) return 'Opening and closing time are the same';
  const overnight = to < from;
  if (overnight) to += 1440;
  if (to - from >= 22 * 60) return 'A day of 22 hours or more looks wrong. Please check the times';
  if (overnight && to - 1440 >= 5 * 60 && to - 1440 <= 11 * 60) return 'Closing between 5 and 11 in the morning looks wrong. Please check AM and PM';
  return null;
}

export type HoursReportResult = { ok: true; hours: string } | { ok: false; error: string };

/** Check the form and build the opening_hours text. */
export function buildOpeningHours(week: unknown): HoursReportResult {
  if (!Array.isArray(week) || week.length !== 7) return { ok: false, error: 'Fill in all seven days' };
  const days: ({ closed: true } | { open: string; close: string })[] = new Array(7);
  // Checked Monday first, the order the form shows, so the first complaint is the first row the person sees.
  for (const { index: i } of WEEK_ORDER) {
    const d = week[i] as DayHours | null;
    if (!d || typeof d !== 'object') return { ok: false, error: `Fill in ${DAY_NAMES[i]}` };
    if (d.closed === true) { days[i] = { closed: true }; continue; }
    // An untouched form field arrives as '' (never pre-filled): say what to do, not "enter hours and minutes"
    if (typeof d.open !== 'string' || typeof d.close !== 'string' || !d.open || !d.close) return { ok: false, error: `${DAY_NAMES[i]}: enter the times, or mark it closed` };
    const problem = daySpanProblem(d.open, d.close);
    if (problem) return { ok: false, error: `${DAY_NAMES[i]}: ${problem}` };
    days[i] = { open: d.open, close: d.close };
  }
  if (days.every((d) => 'closed' in d)) return { ok: false, error: 'Every day is marked closed. Leave the hours out if you do not know them' };
  // Runs of neighbouring days with the same hours become one range: Mo-Fr 11:00-02:00
  const text = (formIndex: number) => { const d = days[formIndex]; return 'closed' in d ? 'off' : `${d.open}-${d.close}`; };
  const parts: string[] = [];
  for (let k = 0; k < 7;) {
    let end = k;
    while (end + 1 < 7 && text(WEEK_ORDER[end + 1].index) === text(WEEK_ORDER[k].index)) end++;
    const label = end === k ? WEEK_ORDER[k].code : end === k + 1 ? `${WEEK_ORDER[k].code},${WEEK_ORDER[end].code}` : `${WEEK_ORDER[k].code}-${WEEK_ORDER[end].code}`;
    parts.push(`${label} ${text(WEEK_ORDER[k].index)}`);
    k = end + 1;
  }
  return { ok: true, hours: parts.join('; ') };
}

/** A form with the same hours on every day (the "copy to all days" helper, and the form's starting point). */
export const sameEveryDay = (d: DayHours): WeekHours => Array.from({ length: 7 }, () => ({ ...d }));

/** The shapes buildOpeningHours writes, and nothing else: anything else coming from storage or the network is ignored. */
const BUILT_HOURS = /^(?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:[-,](?:Mo|Tu|We|Th|Fr|Sa|Su))? (?:off|\d\d:\d\d-\d\d:\d\d))(?:; (?:Mo|Tu|We|Th|Fr|Sa|Su)(?:[-,](?:Mo|Tu|We|Th|Fr|Sa|Su))? (?:off|\d\d:\d\d-\d\d:\d\d)){0,6}$/;

/**
 * Use visitor reports ONLY for places that have no hours from the map or the place's own website: a place with `openingHours` is
 * returned untouched, always. For a place with none, the newest report (by reportedAt) wins. The place carries `hoursReportId`
 * so the page can say "Reported by a visitor" and its author can remove it.
 */
export function withReportedHours<V extends { id: string; openingHours?: string; hoursReportId?: string }>(venues: V[], reports: HoursReport[]): V[] {
  if (!reports.length) return venues;
  const newest = new Map<string, HoursReport>();
  for (const r of reports) {
    if (!r || typeof r.hours !== 'string' || !BUILT_HOURS.test(r.hours)) continue;
    const have = newest.get(r.venueId);
    if (!have || String(r.reportedAt) > String(have.reportedAt)) newest.set(r.venueId, r);
  }
  return venues.map((v) => {
    if (v.openingHours) return v;
    const r = newest.get(v.id);
    return r ? { ...v, openingHours: r.hours, hoursReportId: r.id } : v;
  });
}

/** What the phone shows beside a report. */
export const VISITOR_HOURS_LABEL = 'Reported by a visitor';

/** A shared or saved hours report (hours text already built and checked). */
export interface HoursReport {
  id: string;            // "hrs:<uuid>", made by the phone (also the retry key)
  venueId: string;
  hours: string;         // opening_hours text from buildOpeningHours
  reportedAt: string;    // ISO time
}
export const HOURS_REPORT_ID = /^hrs:[A-Za-z0-9-]{8,64}$/;
