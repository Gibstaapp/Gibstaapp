import { parsePrices } from './src/beer/extract.ts';
const t = ['Draft Beer $2 off draft beer 7', 'Specials $2 off select pints from 3pm-5pm! Join us', 'Beer Menu $2 off any draft beer Mon-Fri from 3pm-7pm', 'we can add $3 to each item ordered (bottles of wine & champagne +$6)'];
for (const x of t) console.log(JSON.stringify(parsePrices(x, 'x').map((p: any) => [p.item, p.price, p.kind])), '<=', x);
