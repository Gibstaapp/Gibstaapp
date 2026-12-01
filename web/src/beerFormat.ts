import { CURRENCY_SYMBOL, type BeerPrice, type OpenStatus, type RankedVenue } from '@gib/shared';

/** Shared by the beer list and the beer map. */
export const money = (n: number, currency: BeerPrice['currency'] = 'USD') => `${CURRENCY_SYMBOL[currency ?? 'USD']}${n % 1 === 0 ? n.toFixed(0) : n.toFixed(2)}`;
export const venueOpen = (r: RankedVenue): OpenStatus => ({ isOpen: r.isOpen, label: r.hoursLabel, ...(r.closingSoon ? { closingSoon: true } : {}) });
