import { describe, expect, it } from 'vitest';
import { friendlyLoadError } from '../../shared/loadError.ts';

describe('friendlyLoadError (the page used to show the browser\'s raw "Failed to fetch")', () => {
  it.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'net::ERR_INTERNET_DISCONNECTED', 'The Internet connection appears to be offline.', '', '  '])('%j becomes a sentence a person can act on', (m) => {
    expect(friendlyLoadError(m)).toBe("Couldn't load the places. Check your connection and try again.");
  });
  it('null and undefined too', () => {
    expect(friendlyLoadError(null)).toMatch(/Check your connection/);
    expect(friendlyLoadError(undefined)).toMatch(/Check your connection/);
  });
  it('a message the app wrote itself is kept', () => {
    expect(friendlyLoadError("Couldn't load today's deals (HTTP 404)")).toBe("Couldn't load today's deals (HTTP 404)");
    expect(friendlyLoadError('Wrong passcode')).toBe('Wrong passcode');
  });
});
