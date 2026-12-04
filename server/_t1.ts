import { extractTextHours } from './src/beer/text-hours.ts';
const cases = [
 'Nashville, TN 37203 Open 7 Days a Week 9:30am - 3:00am Kitchen Hours 10:00am - 1:00am Privacy Policy',
 'cocktail enthusiast WEDnesday to saturday 5 pm - 12 AM now pouring: volume 5 6:30pm – 1:00am sun closed mon closed tue 7:00pm – 1',
 'Dinner Tuesday - Thursday & Sunday: 5:00pm-10:00pm Friday & Saturday: 5:00pm-11:00pm Closed Monday Weekend Brunch Saturday & Sunday: 10:00am-3:00pm Reservations',
 'tiatwinkegs@gmail.com Mon-Thurs 5pm-2am / Fr+Sa 11am-3am / Sun 11am-2am Rosie Twin Kegs',
 'Tue – Fri 9:00 am – 3:00 pm | Appointments Required',
 'Open daily from 7am. See holiday hours',
];
for (const c of cases) console.log(JSON.stringify(extractTextHours(c)), '<=', c.slice(0,60));
