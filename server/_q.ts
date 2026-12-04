import { parseDays, extractHappyHour } from './src/beer/extract.ts';
for (const s of ['every day', 'daily', 'everyday', 'Happy hour every day – open to 5pm', 'every day from 8pm until close']) console.log(JSON.stringify(s), JSON.stringify(parseDays(s)));
console.log(JSON.stringify(extractHappyHour('Camp West runs West Seattle’s best happy hour every day – open to 5pm and from 8pm until close . That’s $2 off all food items', { openTime: '12:00' }).windows.map((w) => [w.start, w.end, w.days])));
