import { extractTextHours } from './src/beer/text-hours.ts';
const T = [
 'HOURS Tuesday – Sunday, 11:30 am – Close HAPPY HOUR 3 pm – 6 pm (Closed on Mondays) RESERVATIONS 1-760-918-2421',
 'HOURS Tuesday – Sunday 11:30 am – Close (Closed on Mondays) HAPPY HOUR 3 pm – 6 pm',
 'HOURS Tues-Sun 11:30am - 10pm Mon closed',
 'Hours Sun – Thu 11 AM – 9 PM Fri – Sat 11 AM – 10 PM Hours vary by location.',
];
for (const t of T) console.log(JSON.stringify(extractTextHours(t)), '<=', t.slice(0, 60));
