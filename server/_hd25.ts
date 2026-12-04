import { extractTextHours } from './src/beer/text-hours.ts';
const t = (s: string) => console.log(JSON.stringify(extractTextHours(s)));
t('Questions 858-751-4BRU HOURS Wed, Thurs, Fri: 12:00 noon – 6:00 pm Saturday: 10:30 am – 2:00 pm Closed Sundays, Mondays & Tuesdays We hope to see you soon!');
t('HOURS Wed, Thurs, Fri: 12:00 pm – 6:00 pm Saturday: 10:30 am – 2:00 pm Closed Sundays, Mondays & Tuesdays');
t('HOURS Mon-Fri: 12:00 pm – 6:00 pm Saturday: 10:30 am – 2:00 pm Sunday: Closed');
