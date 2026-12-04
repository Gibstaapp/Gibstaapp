import { extractTextHours } from './src/beer/text-hours.ts';
const a = 'Hours Sunday to Wednesday, 8 am to 8 pm · Thursday to Saturday, 8 am to 8:30 pm Phone (760) 970-4333 Get directions';
const b = 'Hours Sunday to Wednesday, 8 am to 8 pm Thursday to Saturday, 8 am to 8:30 pm Phone (760) 970-4333 Get directions';
const c = 'Hours Monday to Sunday, 9 am to 7 pm Phone (928) 955-0000 Get directions';
console.log('A with dot  ', extractTextHours(a));
console.log('B without   ', extractTextHours(b));
console.log('C yuma      ', extractTextHours(c));
