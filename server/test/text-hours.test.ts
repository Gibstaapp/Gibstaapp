import { describe, expect, it } from 'vitest';
import { anyTraceOfVenue } from '../src/beer/hints.ts';
import { addressConflict, extractTextHours, hoursNextToAddress, pageHours, plausibleHours } from '../src/beer/text-hours.ts';

// Real page text from live sites (Dec 1 2026): bars that print their hours as plain words.
describe('plain-text hours blocks', () => {
  it.each([
    ['North Park Beer Co', '(619) 255-2994 Hours Sun-Thurs: 12PM-10PM (Kitchen closes at 9pm) Fri-Sat: 12PM-12AM (Kitchen closes at 10pm) T', 'Mo 12:00-22:00; Tu 12:00-22:00; We 12:00-22:00; Th 12:00-22:00; Fr 12:00-24:00; Sa 12:00-24:00; Su 12:00-22:00'],
    ['Belching Beaver', 'Hours Monday: Closed Tuesday: Closed Wednesday - Thursday: 3pm to 10pm Friday & Saturday: 12pm to 12am Sunday: 12pm to 9pm', 'We 15:00-22:00; Th 15:00-22:00; Fr 12:00-24:00; Sa 12:00-24:00; Su 12:00-21:00'],
    ['Wet Stone', 'Ave, San Diego, CA Hours Tues-Sat: 5-10 pm Sunday: 4-9 pm (619) 255-2856 Merch Contact Us', 'Tu 17:00-22:00; We 17:00-22:00; Th 17:00-22:00; Fr 17:00-22:00; Sa 17:00-22:00; Su 16:00-21:00'],
    ['One Door North', 'Hours Monday-Thursday 4:00 PM - 9:00 PM Friday 4:00 PM - 10:00 PM Saturday 11:30 AM - 10:00 PM Sunday 11:30 AM - 9:00 PM', 'Mo 16:00-21:00; Tu 16:00-21:00; We 16:00-21:00; Th 16:00-21:00; Fr 16:00-22:00; Sa 11:30-22:00; Su 11:30-21:00'],
    ['Seven Grand', 'San Diego, CA 92104 Open Daily 4pm – 2am | Happy Hour til 8pm Menus', 'Mo 16:00-02:00; Tu 16:00-02:00; We 16:00-02:00; Th 16:00-02:00; Fr 16:00-02:00; Sa 16:00-02:00; Su 16:00-02:00'],
  ])('%s', (_n, text, want) => { expect(extractTextHours(text)).toBe(want); });
});

describe('it would rather say nothing than guess', () => {
  it.each([
    ['an event night, not opening hours', 'EVERY FRIDAY & SATURDAY 9:00PM-12:30AM Soups, salads & sides'],
    ['happy hour only', 'Hours Happy Hour Mon-Fri 4pm-6pm'],
    ['a day with two different times', 'Hours Mon-Fri 11am-9pm Wed 11am-5pm Sat-Sun 10am-9pm'],
    ['too few days', 'Hours Fri-Sat 4pm-10pm'],
    ['times with no am/pm at all', 'Hours Mon-Sun 11-10'],
    ['no hours words', 'Our menu Mon-Fri 11am-9pm for lunch specials'],
    ['kitchen hours after the heading', 'Hours Kitchen Mon-Sun 11am-9pm'],
  ])('%s', (_n, text) => { expect(extractTextHours(text)).toBeNull(); });
});

describe('page-level', () => {
  it('structured hours win over the text', () => {
    const html = '<script type="application/ld+json">{"@type":"BarOrPub","openingHours":"Mo-Su 10:00-23:00"}</script><p>Hours Mon-Sun 4pm-9pm</p>';
    expect(pageHours(html)).toBe('Mo 10:00-23:00; Tu 10:00-23:00; We 10:00-23:00; Th 10:00-23:00; Fr 10:00-23:00; Sa 10:00-23:00; Su 10:00-23:00');
  });
  it('reads the text of a page with no markup', () => {
    expect(pageHours('<div><h3>Hours</h3><p>Mon&ndash;Fri 11am &ndash; 9pm</p><p>Sat &amp; Sun 10am &ndash; 10pm</p></div>')).toBe('Mo 11:00-21:00; Tu 11:00-21:00; We 11:00-21:00; Th 11:00-21:00; Fr 11:00-21:00; Sa 10:00-22:00; Su 10:00-22:00');
  });
});

describe('safety rules added after checking real sites', () => {
  it('a day the reader did not understand rejects the block (American Junkie: Saturday "1pm* - 2am")', () => {
    expect(extractTextHours('Hours: Tuesday 5pm-2am Wednesday 5pm-2am Thursday 5pm-2am Friday 5pm-2am Saturday 1pm* - 2am *open early for all games Sunday 10am -10pm')).toBeNull();
  });
  it('two named places with their own hours give nothing (3rd Corner)', () => {
    expect(extractTextHours('Hours Ocean Beach Hours: Tuesday-Sunday 11:30am - 10:00pm Encinitas Hours: Tuesday - Sunday 12:00pm - 9:45pm')).toBeNull();
  });
  it('"Closed Mondays" counts as the closed day (Cordova)', () => {
    expect(extractTextHours('Bar Hours Tuesday-Thursday: 5pm – 12am Friday – Saturday: 5pm – 2am Sunday: 5pm – 12am Closed Mondays')).toBe('Tu 17:00-24:00; We 17:00-24:00; Th 17:00-24:00; Fr 17:00-02:00; Sa 17:00-02:00; Su 17:00-24:00');
  });
  it('a marketing "Open Mon-Sat" line must name all 7 days; "Open Daily" is fine', () => {
    expect(extractTextHours('Open Mon–Sat 11 AM–2 AM. NFL Sundays on every screen')).toBeNull();
    expect(extractTextHours('Open Daily 11am - 2am')).toBe('Mo 11:00-02:00; Tu 11:00-02:00; We 11:00-02:00; Th 11:00-02:00; Fr 11:00-02:00; Sa 11:00-02:00; Su 11:00-02:00');
  });
  it('a real Hours block that names Monday as closed in plain words still reads', () => {
    expect(extractTextHours('HOURS OF OPERATION MON CLOSED TUE 3pm – 9pm WED 3pm – 9pm THU 3pm – 9pm FRI 11am – 11pm SAT 11am – 11pm SUN 9am-9pm HAPPY HOUR 51% Off')).toBe('Tu 15:00-21:00; We 15:00-21:00; Th 15:00-21:00; Fr 11:00-23:00; Sa 11:00-23:00; Su 09:00-21:00');
  });
});

describe('split shifts and times no day owns (Mountainside Bar & Grill showed 7-10 am only)', () => {
  it('reads a split shift as two ranges for the day', () => {
    expect(extractTextHours('HOURS Monday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Tuesday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Wednesday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Thursday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Friday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Saturday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Sunday 7:00 AM–10:00 AM 4:00 PM–10:00 PM'))
      .toBe('Mo 07:00-10:00,16:00-22:00; Tu 07:00-10:00,16:00-22:00; We 07:00-10:00,16:00-22:00; Th 07:00-10:00,16:00-22:00; Fr 07:00-10:00,16:00-22:00; Sa 07:00-10:00,16:00-22:00; Su 07:00-10:00,16:00-22:00');
  });
  it('"Open Today" with six other days is read (see the "Today" tests below)', () => {
    expect(extractTextHours('HOURS Open Today 7:00 AM–10:00 AM 4:00 PM–10:00 PM Thursday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Friday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Saturday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Sunday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Monday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Tuesday 7:00 AM–10:00 AM 4:00 PM–10:00 PM')).not.toBeNull();
  });
  it('a dangling second range with no way to place it rejects the block', () => {
    expect(extractTextHours('Hours Mon-Fri 11am-10pm and some other text 4pm-8pm Sat-Sun 9am-11pm')).toBeNull();
  });
});

describe('"Today" instead of one day name (Mammoth: Mountainside Bar & Grill, Yodler)', () => {
  it('Open Today + six other days: Today is the seventh day, split shifts kept', () => {
    const t = 'HOURS Open Today 7:00 AM–10:00 AM 4:00 PM–10:00 PM Thursday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Friday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Saturday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Sunday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Monday 7:00 AM–10:00 AM 4:00 PM–10:00 PM Tuesday 7:00 AM–10:00 AM 4:00 PM–10:00 PM ADDRESS';
    expect(extractTextHours(t)).toBe('Mo 07:00-10:00,16:00-22:00; Tu 07:00-10:00,16:00-22:00; We 07:00-10:00,16:00-22:00; Th 07:00-10:00,16:00-22:00; Fr 07:00-10:00,16:00-22:00; Sa 07:00-10:00,16:00-22:00; Su 07:00-10:00,16:00-22:00');
  });
  it('Closed Today + six other days: Today is the closed one', () => {
    const t = 'HOURS Closed Today Thursday 11:00 AM–5:00 PM Friday 11:00 AM–5:00 PM Saturday 11:00 AM–5:00 PM Sunday 11:00 AM–5:00 PM Monday Closed Tuesday Closed ADDRESS Yodler';
    expect(extractTextHours(t)).toBe('Th 11:00-17:00; Fr 11:00-17:00; Sa 11:00-17:00; Su 11:00-17:00');
  });
  it('Today with fewer than six other days stays unsafe (no guessing)', () => {
    expect(extractTextHours('HOURS Open Today 7:00 AM–10:00 AM Thursday 7:00 AM–10:00 AM Friday 7:00 AM–10:00 AM')).toBeNull();
  });
});

import { extractSiteHours } from '../src/beer/site-hours.ts';
describe('structured data openingHours written as one comma-separated string (Blind Lady Ale House)', () => {
  const ld = (v: string) => `<script type="application/ld+json">{"@type":"LocalBusiness","openingHours":"${v}"}</script>`;
  it('reads "Mo 17:00-00:00, Tu 17:00-00:00, ... Sa 11:30-00:00"', () => {
    const t = extractSiteHours(ld('Mo 17:00-00:00, Tu 17:00-00:00, We 17:00-00:00, Th 17:00-00:00, Fr 11:30-00:00, Sa 11:30-00:00, Su 11:30-00:00'));
    expect(t).toContain('Mo 17:00-24:00');
    expect(t).toContain('Sa 11:30-24:00');
    expect(t?.split(';').length).toBe(7);
  });
  it('still reads "Sa,Su 10:00-24:00" and "Mo-Fr 11:00-02:00, Sa,Su 10:00-03:00"', () => {
    expect(extractSiteHours(ld('Sa,Su 10:00-24:00'))).toContain('Su');
    const t = extractSiteHours(ld('Mo-Fr 11:00-02:00, Sa,Su 10:00-03:00'));
    expect(t).toContain('Mo 11:00-02:00');
    expect(t).toContain('Su 10:00-03:00');
  });
});

describe('hours without an "Hours" heading, and midnight / noon (found by the audit)', () => {
  it('reads a footer line that gives all seven days (The Cottontail)', () => {
    expect(extractTextHours('Thanks for submitting! SUN - THURS 5 PM TO 12 AM • FRI & SAT 5 PM TO 2 AM ENTRANCE IN THE ALLEY 2219 4TH AVE SEATTLE')).toBe('Mo 17:00-24:00; Tu 17:00-24:00; We 17:00-24:00; Th 17:00-24:00; Fr 17:00-02:00; Sa 17:00-02:00; Su 17:00-24:00');
  });
  it('reads "midnight" and "noon" (Groundswell, Maggie Mae\'s)', () => {
    expect(extractTextHours('Chula Vista Monday - Tuesday: 11:30 a.m. - 11 p.m. Wednesday - Sunday: 11:30 a.m. - midnight (619) 934-7676')).toContain('We 11:30-24:00');
    expect(extractTextHours('Hours Monday - Wednesday 4pm - 4am Thursday 3pm-4am Friday - Sunday Noon - 4am')).toContain('Fr 12:00-04:00');
  });
  it('never takes happy-hour, kitchen or partial week blocks as opening hours', () => {
    expect(extractTextHours('Happy Hour Mon-Fri 3pm-6pm Sat-Sun 12pm-6pm')).toBeNull();
    expect(extractTextHours('Kitchen hours Sun-Thu 11am-9pm Fri-Sat 11am-10pm')).toBeNull();
    expect(extractTextHours('Resonate $1 off pints Monday – Thursday: 3:00 pm – 5:30 pm Current Pizza Special')).toBeNull();
  });
});

describe('no-heading hours on a multi-location page', () => {
  it('are not guessed (several street addresses)', () => {
    const page = 'Downtown 120 Main Street SUN - THURS 5 PM TO 12 AM FRI & SAT 5 PM TO 2 AM Beachside 55 Ocean Avenue 900 Harbor Drive';
    expect(extractTextHours(page)).toBeNull();
  });
});

describe('menu words are not other places (The Bonnie)', () => {
  it('"Toggle Navigation Hours and Location ... Visit Us Hours" does not hide the real hours', () => {
    const t = 'Toggle Navigation Hours and Location Menus Visit Us Hours and Location HOURS Monday to Thursday - 4:00 PM to 12:00 AM Friday - 12:00 PM to 2:00 AM Saturday - 10:00 AM to 2:00 AM Sunday - 10:00 AM to 12:00 AM BRUNCH Weekends - 10:00 AM to 3:30 PM';
    expect(extractTextHours(t)).toBe('Mo 16:00-24:00; Tu 16:00-24:00; We 16:00-24:00; Th 16:00-24:00; Fr 12:00-02:00; Sa 10:00-02:00; Su 10:00-24:00');
  });
  it('two real places with their own hours still return nothing', () => {
    const t = 'Ocean Beach Hours Mon-Fri 11am-9pm Sat 10am-10pm Sun 10am-8pm Encinitas Hours Mon-Fri 12pm-8pm Sat 11am-9pm Sun 11am-7pm';
    expect(extractTextHours(t)).toBeNull();
  });
});

describe('several locations on one site: the block next to this place\'s own address (Holy Mountain)', () => {
  const page = 'Interbay Brewery + Taproom 21+ Only 1421 Elliott Ave W Seattle, WA 98119 Get Directions Monday 2pm – 9pm Tuesday 2pm – 9pm Wednesday 2pm – 9pm Thursday 2pm – 9pm Friday 12pm – 10pm Saturday 12pm – 10pm Sunday 12pm – 9pm Phinney Taproom Now Open! 7011 Greenwood Ave N Seattle, WA 98103 Get Directions Monday 4pm – 9pm Tuesday 2pm – 9pm Wednesday 2pm – 9pm Thursday 2pm – 9pm Friday 2pm – 10pm Saturday 12pm – 10pm Sunday 12pm – 9pm';
  it('each location gets its own hours', () => {
    expect(hoursNextToAddress(page, '7011 Greenwood Avenue North')).toBe('Mo 16:00-21:00; Tu 14:00-21:00; We 14:00-21:00; Th 14:00-21:00; Fr 14:00-22:00; Sa 12:00-22:00; Su 12:00-21:00');
    expect(hoursNextToAddress(page, '1421 Elliott Avenue West')).toBe('Mo 14:00-21:00; Tu 14:00-21:00; We 14:00-21:00; Th 14:00-21:00; Fr 12:00-22:00; Sa 12:00-22:00; Su 12:00-21:00');
  });
  it('an address that is not on the page gives nothing', () => {
    expect(hoursNextToAddress(page, '999 Nowhere Street')).toBeNull();
  });
});

describe('a chain page that says hours vary is not this place\'s hours (Best Pizza & Brew)', () => {
  it('returns nothing', () => {
    expect(extractTextHours('Hours Sun – Thu 11 AM – 9 PM Fri – Sat 11 AM – 10 PM Hours vary by location. Check your restaurant’s page.')).toBeNull();
  });
});

// Real page text (Dec 2 2026). Each of these used to give nothing.
describe('hours the reader used to skip', () => {
  it.each([
    // a comma between the days and the times
    ['Common Theory', 'hour of operations Monday - Thursday , 11:30am - 11pm Friday - Saturday , 11:30am - 1am Sunday, 11:30am - 10pm Map Who We Are', 'Mo 11:30-23:00; Tu 11:30-23:00; We 11:30-23:00; Th 11:30-23:00; Fr 11:30-01:00; Sa 11:30-01:00; Su 11:30-22:00'],
    ['Beach Shack', 'Hours & Location Tacos & Bar Fri & Sat, 11am - 6pm Sun-Thurs, 11am - 5pm Property Map', 'Mo 11:00-17:00; Tu 11:00-17:00; We 11:00-17:00; Th 11:00-17:00; Fr 11:00-18:00; Sa 11:00-18:00; Su 11:00-17:00'],
    // a happy-hour line right before the week's hours must not hide Monday ("MONDAY: CLOSED")
    ['Majorette', 'KITCHEN OPEN OPEN - 9PM HAPPY HOUR TUESDAY - FRIDAY 3PM - 5PM MONDAY: CLOSED TUESDAY-THURSDAY : 3PM – 11PM FRIDAY–SATURDAY: 3PM – 12AM SUNDAY: 1PM - 9PM Get Directions', 'Tu 15:00-23:00; We 15:00-23:00; Th 15:00-23:00; Fr 15:00-24:00; Sa 15:00-24:00; Su 13:00-21:00'],
  ])('%s', (_n, text, want) => { expect(extractTextHours(text)).toBe(want); });

  it('menu labels that end in "Hours" are not a second location (The Canyon)', () => {
    const page = 'Wings Game Day Hours & Location Open late, corner of Telegraph and 805. Weekly opening hours for The Canyon Sports Pub & Grill Sunday 12:00 PM – 1:00 AM Monday 3:00 PM – 1:00 AM Tuesday 3:00 PM – 1:00 AM Wednesday 3:00 PM – 2:00 AM Thursday 3:00 PM – 2:00 AM Friday 12:00 PM – 2:00 AM Saturday 12:00 PM – 2:00 AM Order Online Hours See today\'s hours Find Us';
    expect(extractTextHours(page)).toBe('Mo 15:00-01:00; Tu 15:00-01:00; We 15:00-02:00; Th 15:00-02:00; Fr 12:00-02:00; Sa 12:00-02:00; Su 12:00-01:00');
  });

  it('two real locations with hours after each label are still ambiguous', () => {
    expect(extractTextHours('Interbay Hours Monday 2pm-9pm Tuesday 2pm-9pm Wednesday 2pm-9pm Thursday 2pm-9pm Friday 2pm-9pm Saturday 2pm-9pm Sunday 2pm-9pm Phinney Hours Monday 4pm-9pm Tuesday 4pm-9pm Wednesday 4pm-9pm Thursday 4pm-9pm Friday 4pm-9pm Saturday 4pm-9pm Sunday 4pm-9pm')).toBeNull();
  });

  it('a happy-hour list that does not cover the week is never taken for opening hours', () => {
    expect(extractTextHours('HAPPY HOUR MONDAY - THURSDAY 4PM - 6PM FRIDAY 3PM - 6PM SATURDAY 12PM - 6PM')).toBeNull();
  });
});

describe('a page with one "Hours" heading per location (Kennedy\'s Karne: El Centro and Yuma)', () => {
  const page = 'El Centro 1239 Adams Ave. El Centro, CA 92243 Hours Sunday to Wednesday, 8 am to 8 pm · Thursday to Saturday, 8 am to 8:30 pm Phone (760) 970-4333 Get directions Yuma 380 E 16th St. Yuma, AZ 85364 Hours Monday to Sunday, 9 am to 7 pm Phone (928) 955-0000 Get directions';
  it('gives no hours when it cannot tell whose they are (never the last location\'s)', () => {
    expect(extractTextHours(page)).toBeNull();
  });
  it('gives each place its own hours by street address, stopping at an address like "16th St"', () => {
    expect(hoursNextToAddress(page, '1239 Adams Ave')).toBe('Mo 08:00-20:00; Tu 08:00-20:00; We 08:00-20:00; Th 08:00-20:30; Fr 08:00-20:30; Sa 08:00-20:30; Su 08:00-20:00');
    expect(hoursNextToAddress(page, '380 E 16th St')).toBe('Mo 09:00-19:00; Tu 09:00-19:00; We 09:00-19:00; Th 09:00-19:00; Fr 09:00-19:00; Sa 09:00-19:00; Su 09:00-19:00');
  });
});

describe('a happy-hour line is not opening hours (Whistle Stop)', () => {
  it('"EVERYDAY 4 PM-7 PM" right after a happy-hour offer gives nothing', () => {
    expect(extractTextHours('2236 Fern Street, San Diego, 92104 Happy Hour! $1 off Taps & Spirits EVERYDAY 4 PM-7 PM! menu ABOUT US BOOKING INFO CONTACT US')).toBeNull();
  });
  it('but a week of hours that follows a happy-hour line with its own times is still read (Majorette)', () => {
    expect(extractTextHours('KITCHEN OPEN OPEN - 9PM HAPPY HOUR TUESDAY - FRIDAY 3PM - 5PM MONDAY: CLOSED TUESDAY-THURSDAY : 3PM – 11PM FRIDAY–SATURDAY: 3PM – 12AM SUNDAY: 1PM - 9PM Get Directions'))
      .toBe('Tu 15:00-23:00; We 15:00-23:00; Th 15:00-23:00; Fr 15:00-24:00; Sa 15:00-24:00; Su 13:00-21:00');
  });
});

// A site's hours replace the map's, so hours from a page about another address must never be used (found Dec 2 on real pages).
describe('hours from a page about another address are dropped', () => {
  const kennedys = '<html><body>El Centro 1239 Adams Ave. El Centro, CA 92243 Hours Sunday to Wednesday, 8 am to 8 pm Thursday to Saturday, 8 am to 8:30 pm Yuma 380 E 16th St. Yuma, AZ 85364 Hours Monday to Sunday, 9 am to 7 pm</body></html>';
  it('Kennedy\'s Karne in Escondido is not El Centro or Yuma', () => {
    expect(pageHours(kennedys, { address: '1760 East Valley Parkway, Escondido' })).toBeNull();
  });
  it('but the El Centro store gets its own hours', () => {
    expect(pageHours(kennedys, { address: '1239 Adams Avenue' })).toBe('Mo 08:00-20:00; Tu 08:00-20:00; We 08:00-20:00; Th 08:00-20:30; Fr 08:00-20:30; Sa 08:00-20:30; Su 08:00-20:00');
  });
  const crafted = '<html><body>Hours Business Hours Mon - Fri 5:30 AM - 10:00 PM Sat 6:00 AM - 10:00 PM Sun 6:00 AM - 9:00 PM Delivery Hours Mon - Sat 7:00 AM - 8:00 PM Contact Us (760) 489-2665 615 West El Norte Parkway, Escondido, CA 92026</body></html>';
  it('a footer naming another branch rejects the hours (Crafted Selections @ Bancroft)', () => {
    expect(pageHours(crafted, { address: '3504 Bancroft Dr' })).toBeNull();
  });
  it('the branch the footer names keeps them', () => {
    expect(pageHours(crafted, { address: '615 W El Norte Pkwy' })).toBe('Mo 05:30-22:00; Tu 05:30-22:00; We 05:30-22:00; Th 05:30-22:00; Fr 05:30-22:00; Sa 06:00-22:00; Su 06:00-21:00');
  });
  it('a page that prints no street address is not judged', () => {
    expect(pageHours('<html><body>Hours Monday-Thursday 4:00 PM - 9:00 PM Friday 4:00 PM - 10:00 PM Saturday 11:30 AM - 10:00 PM Sunday 11:30 AM - 9:00 PM</body></html>', { address: '3504 Bancroft Dr' })).not.toBeNull();
  });
  it('a place with no street number on a page that lists two addresses is ambiguous', () => {
    expect(addressConflict('A 100 Main St and B 200 Oak Ave', 'Escondido')).toBe(true);
    expect(addressConflict('Only 100 Main St', 'Escondido')).toBe(false);
  });
  it('"East Valley Parkway" matches "1760 E Valley Pkwy"', () => {
    expect(addressConflict('Visit 1760 E Valley Pkwy today', '1760 East Valley Parkway, Escondido')).toBe(false);
  });
  it('opening times are not street addresses', () => {
    expect(addressConflict('Open 11 am to 9 pm Place your order Mon 10 am Dr', '3504 Bancroft Dr')).toBe(false);
  });
});

describe('addressConflict: same street, wrong house number in the map data (Beach Shack)', () => {
  const page = 'Hotel del Coronado 1500 Orange Ave. Beach Shack at 1277 R.H. Dana Place Hours Fri & Sat, 11am - 6pm';
  it('accepts a single address on the place\'s street', () => {
    expect(addressConflict(page, '12 RH Dana Pl')).toBe(false);
  });
  it('rejects when the page has several addresses on the street and none is ours', () => {
    expect(addressConflict('A 1234 Main St and B 5600 Main St', '800 Main St')).toBe(true);
    expect(addressConflict('A 1234 Main St and B 5600 Main St', '5600 Main St')).toBe(false);
  });
});

describe('addressConflict: the same address spelled differently is not a conflict (audit, Dec 2)', () => {
  it.each([
    ['1108 NW 52nd St and 6704 NE 181st St', '1108 Northwest 52nd Street, Seattle'],
    ['Visit us at 2830 NW Market St', '2830 Northwest Market Street, Seattle'],
    ['14679 NE 95th St', '14679 Northeast 95th Street, Redmond'],
    ['Find us: 258 Third Avenue', '258 3rd Avenue'],
  ])('%s vs %s', (text, address) => { expect(addressConflict(text, address)).toBe(false); });
  it('one address written two ways is still one address', () => {
    expect(addressConflict('3815 30th St ... 3815 30th Street', undefined)).toBe(false);
  });
  it('another branch\'s address still conflicts (Uli\'s at Pike Place vs Rainier Ave)', () => {
    expect(addressConflict('Uli\'s Famous Sausage 843 Rainier Ave S', '1511 Pike Place, Seattle')).toBe(true);
  });
});

describe('plausibleHours: values a template or typo could have made (first San Diego refresh, Dec 2)', () => {
  it.each([
    ['all-day placeholder (Keg N Bottle)', 'Mo 00:00-23:59; Tu 00:00-23:59; We 00:00-23:59; Th 00:00-23:59; Fr 00:00-23:59; Sa 00:00-23:59; Su 00:00-23:59', false],
    ['three days only (Yard House)', 'Mo 11:00-23:00; Tu 11:00-23:00; We 11:00-23:00', false],
    ['a 19-hour day (Fathom Bistro)', 'Tu 13:00-20:00; We 13:00-20:00; Th 13:00-20:00; Fr 13:00-08:00; Sa 10:00-08:00; Su 10:00-20:00', false],
    ['a normal bar week', 'Mo 15:00-01:00; Tu 15:00-01:00; We 15:00-02:00; Th 15:00-02:00; Fr 12:00-02:00; Sa 12:00-02:00; Su 12:00-01:00', true],
    ['a bakery', 'Mo 05:30-22:00; Tu 05:30-22:00; We 05:30-22:00; Th 05:30-22:00; Fr 05:30-22:00; Sa 06:00-22:00; Su 06:00-21:00', true],
    ['closed Monday, six days', 'Tu 15:00-23:00; We 15:00-23:00; Th 15:00-23:00; Fr 15:00-24:00; Sa 15:00-24:00; Su 13:00-21:00', true],
    ['a split shift', 'Mo 11:00-14:00,17:00-23:00; Tu 11:00-14:00,17:00-23:00; We 11:00-14:00,17:00-23:00; Th 11:00-14:00,17:00-23:00', true],
  ])('%s', (_n, h, want) => { expect(plausibleHours(h)).toBe(want); });
  it('pageHours refuses a markup placeholder', () => {
    const ld = '<script type="application/ld+json">{"@type":"LocalBusiness","openingHours":["Mo-Su 00:00-23:59"]}</script>';
    expect(pageHours(`<html>${ld}<body>Keg N Bottle</body></html>`)).toBeNull();
  });
});

describe('plausibleHours: a close at exactly 12:00 is ambiguous (Tradewinds)', () => {
  it('"08:00-12:00" is refused, "12:00-24:00" and "11:00-02:00" are fine', () => {
    expect(plausibleHours('Mo 08:00-23:30; Tu 08:00-23:30; We 08:00-23:30; Th 08:00-23:30; Fr 08:00-12:00; Sa 08:00-12:00; Su 08:00-23:30')).toBe(false);
    expect(plausibleHours('Mo 12:00-24:00; Tu 12:00-24:00; We 12:00-24:00; Th 12:00-24:00; Fr 11:00-02:00')).toBe(true);
  });
});

describe('plausibleHours: early-opening bars are real (Silver Fox, Baba Yaga)', () => {
  it('06:00-02:00 and 07:00-02:00 and 11:00-04:00 pass', () => {
    expect(plausibleHours('Mo 06:00-02:00; Tu 06:00-02:00; We 06:00-02:00; Th 06:00-02:00; Fr 06:00-02:00; Sa 06:00-02:00; Su 06:00-02:00')).toBe(true);
    expect(plausibleHours('Mo 07:00-02:00; Tu 07:00-02:00; We 07:00-02:00; Th 07:00-02:00; Fr 07:00-02:00')).toBe(true);
    expect(plausibleHours('Mo 11:00-04:00; Tu 11:00-04:00; We 11:00-04:00; Th 11:00-04:00; Fr 11:00-04:00')).toBe(true);
  });
  it('a 22-hour day and an overnight close at 8 AM are refused', () => {
    expect(plausibleHours('Mo 02:00-24:00; Tu 02:00-24:00; We 02:00-24:00; Th 02:00-24:00')).toBe(false);
    expect(plausibleHours('Mo 13:00-08:00; Tu 13:00-08:00; We 13:00-08:00; Th 13:00-08:00')).toBe(false);
  });
});

describe('site markup: "00:00-00:00" is a closed day, not open all day (The Dandy, 5 Star)', () => {
  it('leaves Monday and Sunday out', () => {
    const ld = (v: string) => `<script type="application/ld+json">{"@type":"LocalBusiness","openingHours":"${v}"}</script>`;
    const t = extractSiteHours(ld('Mo 00:00-00:00, Tu 16:00-20:00, We 16:00-20:00, Th 16:00-21:00, Fr 16:00-21:00, Sa 16:00-21:00, Su 00:00-00:00'));
    expect(t).toBe('Tu 16:00-20:00; We 16:00-20:00; Th 16:00-21:00; Fr 16:00-21:00; Sa 16:00-21:00');
  });
});

import { dropSharedHours } from '../src/beer/websites.ts';
import { addressOnPage } from '../src/beer/text-hours.ts';
describe('places sharing one page and identical hours (Duck Foot, North Park Beer Co, Varlamos)', () => {
  const week = 'Mo 14:00-21:00; Tu 13:00-21:00; We 12:00-22:00; Th 12:00-22:00; Fr 12:00-22:00';
  const A = '978 N Coast Hwy 101', B = '8920 Kenamar Dr';
  const v = (id: string, address?: string, website = 'https://duckfootbeer.com') => ({ id, address, website });
  const txt = (...a: string[]) => `Hours ${week} Find us at ${a.join(' | ')}`;
  it('drops both when neither page prints its address', () => {
    const hours = { a: week, b: week };
    expect(dropSharedHours([v('a', A), v('b', B)], hours, new Map())).toBe(2);
    expect(hours).toEqual({});
  });
  it('keeps the one whose page prints only its own address', () => {
    const hours = { a: week, b: week }, rejected: Record<string, string> = {};
    const pages = new Map([['a', txt('978 N Coast Highway 101')], ['b', txt('8920 Kenamar Drive')]]);
    expect(dropSharedHours([v('a', A), v('b', B)], hours, pages, rejected)).toBe(0);
  });
  it('drops a place whose page prints its own address AND a sister\'s (one page, three addresses)', () => {
    const hours = { a: week, b: week };
    const both = txt('978 N Coast Highway 101', '8920 Kenamar Drive');
    expect(dropSharedHours([v('a', A), v('b', B)], hours, new Map([['a', both], ['b', both]]))).toBe(2);
  });
  it('different pages of one host are not grouped (a location page of its own)', () => {
    const hours = { a: week, b: week };
    expect(dropSharedHours([v('a', A, 'https://x.com/redmond'), v('b', B, 'https://x.com/lynnwood')], hours, new Map())).toBe(0);
  });
  it('a twin with no address is unknown, not a different place', () => {
    const hours = { a: week, b: week };
    expect(dropSharedHours([v('a', '3617 NE 45th St', 'https://varlamospizza.com'), v('b', undefined, 'https://varlamospizza.com/')], hours, new Map())).toBe(0);
  });
  it('leaves different hours and one place listed twice alone', () => {
    const hours = { a: week, b: 'Mo 11:00-22:00; Tu 11:00-22:00; We 11:00-22:00; Th 11:00-22:00', c: week, d: week };
    expect(dropSharedHours([v('a', '1 A St'), v('b', '2 B St'), v('c', '5 Solo Ave', 'https://solo.com'), v('d', '5 Solo Ave', 'https://solo.com')], hours, new Map())).toBe(0);
  });
  it('reports what it refused', () => {
    const hours = { a: week, b: week }, rejected: Record<string, string> = {};
    dropSharedHours([v('a', A), v('b', B)], hours, new Map(), rejected);
    expect(rejected).toEqual({ a: week, b: week });
  });
  it('addressOnPage needs the number and the street', () => {
    expect(addressOnPage('Visit us at 8920 Kenamar Drive, San Diego', '8920 Kenamar Dr')).toBe(true);
    expect(addressOnPage('Visit us at 978 N Coast Highway 101', '8920 Kenamar Dr')).toBe(false);
    expect(addressOnPage('no address here', '8920 Kenamar Dr')).toBe(false);
  });
});

describe('anyTraceOfVenue: a domain that starts the name is a trace (Lost Abbey)', () => {
  it('lostabbey.com for Lostabbeychurch', () => { expect(anyTraceOfVenue('Lostabbeychurch', 'Tasting room', 'http://lostabbey.com')).toBe(true); });
});

describe('same address spelled two ways is one address (Harland, Finn MacCool\'s, BJ\'s Redmond)', () => {
  const week = 'Mo 11:00-21:00; Tu 11:00-21:00; We 11:00-21:00; Th 11:00-21:00; Fr 11:00-22:00';
  it('does not call twin listings a chain', () => {
    const hours = { a: week, b: week };
    const w = 'https://www.harlandbeer.com';
    expect(dropSharedHours([{ id: 'a', address: '4112 Napier St', website: w }, { id: 'b', address: '4112 Napier Street, San Diego', website: w }], hours, new Map())).toBe(0);
    expect(dropSharedHours([{ id: 'a', address: '4217 University Wy NE', website: w }, { id: 'b', address: '4217 University Way NE', website: w }], hours, new Map())).toBe(0);
  });
});
describe('anyTraceOfVenue with www', () => {
  it('www.lostabbey.com for Lostabbeychurch', () => { expect(anyTraceOfVenue('Lostabbeychurch', 'Tasting room', 'http://www.lostabbey.com')).toBe(true); });
});

import { withoutUnprovenSharedHours, pageAddressKeys } from '../src/beer/text-hours.ts';
describe('export-time check of shared site hours (Mr. B\'s, Pocket Bar)', () => {
  const week = 'Mo 12:00-23:00; Tu 12:00-23:00; We 12:00-23:00; Th 12:00-23:00; Fr 12:00-24:00';
  const v = (id: string, address: string, extra: object = {}) => ({ id, address, website: 'https://x.com/', openingHours: week, hoursFrom: 'site' as const, ...extra });
  it('keeps the one with page evidence, drops the stale sister copy without it', () => {
    const r = withoutUnprovenSharedHours([v('a', '455 West 48th St', { hoursAddrOk: true }), v('b', '462 West 49th St')]);
    expect(r.dropped).toBe(1);
    expect(r.venues.find((x) => x.id === 'a')!.openingHours).toBe(week);
    expect(r.venues.find((x) => x.id === 'b')!.openingHours).toBeUndefined();
  });
  it('keeps both when both have evidence', () => {
    expect(withoutUnprovenSharedHours([v('a', '455 West 48th St', { hoursAddrOk: true }), v('b', '462 West 49th St', { hoursAddrOk: true })]).dropped).toBe(0);
  });
  it('never touches the map\'s own hours (no hoursFrom), a lone place, or one address spelled twice', () => {
    expect(withoutUnprovenSharedHours([v('a', '1 A St', { hoursFrom: undefined }), v('b', '2 B St', { hoursFrom: undefined })]).dropped).toBe(0);
    expect(withoutUnprovenSharedHours([v('a', '1 A St')]).dropped).toBe(0);
    expect(withoutUnprovenSharedHours([v('a', '4112 Napier St'), v('b', '4112 Napier Street, San Diego')]).dropped).toBe(0);
  });
  it('pageAddressKeys counts distinct addresses', () => {
    expect(pageAddressKeys('Find us at 455 West 48th Street and 462 West 49th Street').size).toBe(2);
    expect(pageAddressKeys('455 West 48th St | 455 West 48th Street').size).toBe(1);
  });
});

import { pickHoursPage } from '../src/beer/websites.ts';
describe('keeping the map\'s hours while the site\'s are shown (Local Tide)', () => {
  const week = 'Mo 12:00-23:00; Tu 12:00-23:00; We 12:00-23:00; Th 12:00-23:00; Fr 12:00-24:00';
  it('export-time drop puts the map hours back instead of leaving none', () => {
    const v = (id: string, address: string, extra: object = {}) => ({ id, address, website: 'https://x.com/', openingHours: week, hoursFrom: 'site' as const, mapHours: 'Mo-Su 11:00-22:00', ...extra });
    const r = withoutUnprovenSharedHours([v('a', '455 West 48th St'), v('b', '462 West 49th St')]);
    expect(r.venues.map((x) => x.openingHours)).toEqual(['Mo-Su 11:00-22:00', 'Mo-Su 11:00-22:00']);
    expect(r.venues[0].hoursFrom).toBeUndefined();
  });
});
describe('pickHoursPage: a multi-location site\'s own page for the place (North Park Beer Co)', () => {
  const block = 'Hours Mon 3pm-10pm Tue 12pm-10pm Wed 12pm-10pm Thu 12pm-10pm Fri 12pm-11pm Sat 12pm-11pm Sun 12pm-9pm';
  const home = `<html><body>${block} Locations 3095 5th Avenue and 3801 Ingraham Street and 3038 University Avenue</body></html>`;
  const tab = `<html><body>${block} Visit 3801 Ingraham Street San Diego</body></html>`;
  it('prefers the page printing only its own address', () => {
    const got = pickHoursPage([['https://x.com/', home], ['https://x.com/pb', tab]] as [string, string][], { address: '3801 Ingraham St' });
    expect(got?.[0]).toBe('https://x.com/pb');
  });
  it('falls back to the first page that gives hours', () => {
    expect(pickHoursPage([['https://x.com/', home]] as [string, string][], { address: '3801 Ingraham St' })?.[0]).toBe('https://x.com/');
  });
});

import { keepKnown } from '../src/beer/overture.ts';
describe('Overture-only places: carried hours are the site\'s (Duck Foot)', () => {
  const week = 'Mo 14:00-21:00; Tu 13:00-21:00; We 12:00-22:00; Th 12:00-22:00; Fr 12:00-22:00';
  it('keepKnown flags carried-over hours as the site\'s', () => {
    const [out] = keepKnown([{ id: 'overture:1', name: 'D', lat: 1, lng: 1, kind: 'brewery', source: 'overture' } as any], [{ id: 'overture:1', openingHours: week, hoursAddrOk: true } as any]);
    expect(out.hoursFrom).toBe('site');
    expect(out.hoursAddrOk).toBe(true);
  });
  it('the export check judges Overture-only places even without the flag', () => {
    const v = (id: string, address: string) => ({ id, address, website: 'https://duckfootbeer.com', openingHours: week, source: 'overture' });
    expect(withoutUnprovenSharedHours([v('a', '978 N Coast Hwy 101'), v('b', '8920 Kenamar Dr')]).dropped).toBe(2);
  });
});

describe('export check groups by host (Duck Foot: own page + home page, both print both addresses)', () => {
  const week = 'Mo 14:00-21:00; Tu 13:00-21:00; We 12:00-22:00; Th 12:00-22:00; Fr 12:00-22:00';
  const v = (id: string, address: string, website: string, extra: object = {}) => ({ id, address, website, openingHours: week, hoursFrom: 'site' as const, ...extra });
  it('drops both when neither has proof, even though their website fields are different pages', () => {
    expect(withoutUnprovenSharedHours([v('a', '978 N Coast Hwy 101', 'https://duckfootbeer.com/leucadia'), v('b', '8920 Kenamar Dr', 'https://duckfootbeer.com')]).dropped).toBe(2);
  });
  it('keeps a location page that has proof, drops the one without', () => {
    const r = withoutUnprovenSharedHours([v('a', '978 N Coast Hwy 101', 'https://duckfootbeer.com/leucadia', { hoursAddrOk: true }), v('b', '8920 Kenamar Dr', 'https://duckfootbeer.com')]);
    expect(r.dropped).toBe(1);
  });
});

import { structuredAddressProves } from '../src/beer/text-hours.ts';
describe('structured data proof (Applebee\'s location pages)', () => {
  const ld = (street: string, withHours = true) => `<html><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Restaurant', name: "Applebee's", address: { '@type': 'PostalAddress', streetAddress: street }, ...(withHours ? { openingHoursSpecification: [{ dayOfWeek: 'Monday', opens: '11:00', closes: '23:00' }] } : {}) })}</script><body>Nearby: 107 Fletcher Parkway, 3030 Plaza Bonita Road</body></html>`;
  it('proves a page whose markup names the venue\'s own address beside its hours', () => {
    expect(structuredAddressProves(ld('9480 East Mira Mesa Blvd. '), '9480 Mira Mesa Boulevard, San Diego')).toBe(true);
  });
  it('does not prove another address, or an address without hours', () => {
    expect(structuredAddressProves(ld('3030 Plaza Bonita Road'), '9480 Mira Mesa Boulevard')).toBe(false);
    expect(structuredAddressProves(ld('9480 East Mira Mesa Blvd.', false), '9480 Mira Mesa Boulevard')).toBe(false);
    expect(structuredAddressProves('<html>no markup</html>', '9480 Mira Mesa Boulevard')).toBe(false);
  });
  it('dropSharedHours keeps a place proven by markup although its text lists sisters', () => {
    const week = 'Mo 11:00-23:00; Tu 11:00-23:00; We 11:00-23:00; Th 11:00-23:00; Fr 11:00-24:00';
    const hours = { a: week, b: week };
    const both = 'Mira Mesa 9480 East Mira Mesa Blvd. Nearby 107 Fletcher Parkway';
    const venues = [{ id: 'a', address: '9480 Mira Mesa Boulevard', website: 'https://r.applebees.com' }, { id: 'b', address: '107 Fletcher Parkway', website: 'https://r.applebees.com' }];
    expect(dropSharedHours(venues, hours, new Map([['a', both], ['b', both]]), {}, new Set(['a']))).toBe(1);
  });
});

// Hours laid out as a row of day names and a row of times (Junkyard Sports Bar & Grill, Oceanside, Dec 4 2026).
describe('column-layout hours (days in one row, times in the next)', () => {
  const junkyard = 'NEIGHBORHOOD SPORTSBAR Order Online! SUN MON TUE-THUR FRI SAT 9:00 AM – 11:00 PM 11:30 AM – 11:00 PM 11:30 AM – 12:00 AM 11:30 AM – 1:00 AM 9:00 AM – 1:00 AM 3617 Ocean Ranch Blvd.';
  it('matches each day name to the time under it', () => {
    expect(extractTextHours(junkyard)).toBe('Mo 11:30-23:00; Tu 11:30-24:00; We 11:30-24:00; Th 11:30-24:00; Fr 11:30-01:00; Sa 09:00-01:00; Su 09:00-23:00');
  });
  it.each([
    ['fewer times than day names', 'SUN MON TUE-THUR FRI SAT 9:00 AM – 11:00 PM 11:30 AM – 11:00 PM 11:30 AM – 12:00 AM'],
    ['a happy-hour table', 'HAPPY HOUR SUN MON TUE-THUR FRI SAT 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM'],
    ['a day named twice', 'MON-FRI TUE SAT SUN 9:00 AM – 5:00 PM 9:00 AM – 5:00 PM 9:00 AM – 5:00 PM 9:00 AM – 5:00 PM'],
    ['only some of the week', 'FRI SAT 5:00 PM – 11:00 PM 5:00 PM – 1:00 AM'],
  ])('refuses %s', (_n, text) => { expect(extractTextHours(text)).toBeNull(); });
});

// Champion Wine Cellars (Seattle): a dot between day and time, and "Closed" followed by the next day's label.
describe('"Sunday · Closed Thursday Tastings": Closed belongs to the day before it', () => {
  it('reads Monday-Saturday and a closed Sunday', () => {
    expect(extractTextHours('Visit Us 8515 Greenwood Ave N Seattle, WA 98103 Hours Monday-Saturday · 11AM-7PM Sunday · Closed Thursday Tastings · 5:30PM-7:30PM Get Directions'))
      .toBe('Mo 11:00-19:00; Tu 11:00-19:00; We 11:00-19:00; Th 11:00-19:00; Fr 11:00-19:00; Sa 11:00-19:00');
  });
  it('still reads "Closed Mondays" as a closed Monday', () => {
    expect(extractTextHours('Hours Tue-Sun 11am-9pm Closed Mondays')).toBe('Tu 11:00-21:00; We 11:00-21:00; Th 11:00-21:00; Fr 11:00-21:00; Sa 11:00-21:00; Su 11:00-21:00');
  });
});
