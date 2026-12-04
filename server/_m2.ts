import { extractTextHours } from './src/beer/text-hours.ts';
const T: Record<string, string> = {
  bonnie: 'HOURS Monday to Thursday - 4:00 PM to 12:00 AM Friday - 12:00 PM to 2:00 AM Saturday - 10:00 AM to 2:00 AM Sunday - 10:00 AM to 12:00 AM BRUNCH Weekends 10am',
  holy: 'Open! 7011 Greenwood Ave N Seattle, WA 98103 Get Directions Monday 4pm – 9pm Tuesday 2pm – 9pm Wednesday 2pm – 9pm Thursday 2pm – 9pm Friday 2pm – 10pm Saturday 12pm – 10pm Sunday 12pm – 9pm',
  lom: 'Hours Mon 4pm-11pm Tue 4pm-11pm Wed 4pm-11pm Thu 4pm-11am Fri 4pm-2am Sat 11m-2am Sun 11am-11pm Vinyl Hours',
  dragon: 'HOURS Tuesday – Sunday, 11:30 am – Close HAPPY HOUR 3 pm – 6 pm (Closed on Mondays) RESERVATIONS',
  sugar: 'HOURS Open until 9:30 PM on SUN, WED + Last Call for Food is 9PM Open until 1AM on THU + Last Call for Food is 12:30AM',
};
for (const [k, v] of Object.entries(T)) console.log(k.padEnd(7), JSON.stringify(extractTextHours(v)));
