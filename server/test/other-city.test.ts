import { describe, expect, it } from 'vitest';
import { otherCityPage } from '../src/beer/other-city.ts';

describe('a place in one of the "other" cities is not told its own city page is elsewhere (Seattle is a launch city)', () => {
  const seattleBar = { lat: 47.61, lng: -122.33, city: 'Seattle' };
  it('a Seattle bar keeps its own /seattle/ pages; a San Diego bar still drops them', () => {
    expect(otherCityPage('https://brand.com/seattle/happy-hour', 'us', 'https://brand.com', seattleBar)).toBe(false);
    expect(otherCityPage('https://brand.com/seattle-menus/', 'us', 'https://brand.com', { lat: 47.65, lng: -122.3 })).toBe(false); // no address city: by position
    expect(otherCityPage('https://brand.com/seattle/happy-hour', 'us', 'https://brand.com', { lat: 32.7, lng: -117.1, city: 'San Diego' })).toBe(true);
    expect(otherCityPage('https://brand.com/miami/happy-hour', 'us', 'https://brand.com', seattleBar)).toBe(true);
  });
  it('without a position it behaves as before', () => {
    expect(otherCityPage('https://brand.com/seattle/happy-hour', 'us', 'https://brand.com')).toBe(true);
  });
});
