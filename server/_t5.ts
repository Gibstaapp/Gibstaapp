import { extractTextHours } from './src/beer/text-hours.ts';
const ok = 'YOUR NEW FAVORITE NEIGHBORHOOD SPORTSBAR Order Online! SUN MON TUE-THUR FRI SAT 9:00 AM – 11:00 PM 11:30 AM – 11:00 PM 11:30 AM – 12:00 AM 11:30 AM – 1:00 AM 9:00 AM – 1:00 AM 3617 Ocean Ranch Blvd';
console.log(extractTextHours(ok));
console.log('count mismatch', extractTextHours('SUN MON TUE-THUR FRI SAT 9:00 AM – 11:00 PM 11:30 AM – 11:00 PM 11:30 AM – 12:00 AM'));
console.log('happy hour table', extractTextHours('HAPPY HOUR SUN MON TUE-THUR FRI SAT 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM 3:00 PM – 6:00 PM'));
console.log('overlap', extractTextHours('MON-FRI TUE SAT SUN 9:00 AM – 5:00 PM 9:00 AM – 5:00 PM 9:00 AM – 5:00 PM 9:00 AM – 5:00 PM'));
