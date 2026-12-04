import { extractTextHours } from './src/beer/text-hours.ts';
const T: Record<string, string> = {
  canyonBlock: 'Weekly opening hours for The Canyon Sports Pub & Grill Sunday 12:00 PM – 1:00 AM Monday 3:00 PM – 1:00 AM Tuesday 3:00 PM – 1:00 AM Wednesday 3:00 PM – 2:00 AM Thursday 3:00 PM – 2:00 AM Friday 12:00 PM – 2:00 AM Saturday 12:00 PM – 2:00 AM Back to top',
  canyonNoFor: 'Weekly opening hours Sunday 12:00 PM – 1:00 AM Monday 3:00 PM – 1:00 AM Tuesday 3:00 PM – 1:00 AM Wednesday 3:00 PM – 2:00 AM Thursday 3:00 PM – 2:00 AM Friday 12:00 PM – 2:00 AM Saturday 12:00 PM – 2:00 AM',
  canyonHours: 'Hours Sunday 12:00 PM – 1:00 AM Monday 3:00 PM – 1:00 AM Tuesday 3:00 PM – 1:00 AM Wednesday 3:00 PM – 2:00 AM Thursday 3:00 PM – 2:00 AM Friday 12:00 PM – 2:00 AM Saturday 12:00 PM – 2:00 AM',
  beachShack: 'Hours & Location Tacos & Bar Fri & Sat, 11am - 6pm Sun-Thurs, 11am - 5pm Property Map',
  commonTheory: 'hour of operations Monday - Thursday , 11:30am - 11pm Friday - Saturday , 11:30am - 1am Sunday, 11:30am - 10pm Map Who We Are',
  majorette: 'KITCHEN OPEN OPEN - 9PM HAPPY HOUR TUESDAY - FRIDAY 3PM - 5PM MONDAY: CLOSED TUESDAY-THURSDAY : 3PM – 11PM FRIDAY–SATURDAY: 3PM – 12AM SUNDAY: 1PM - 9PM Get Directions',
  eastbound: '10053 Maine Ave Lakeside, CA 92040 OPEN 10AM - 11PM MON - THUR OPEN 10AM - 12AM FRI OPEN 9AM - 12AM SAT OPEN 9AM - 11PM SUN Facebook Instagram',
};
for (const [k, v] of Object.entries(T)) console.log(k.padEnd(14), '->', extractTextHours(v));
