import { expect, test } from 'vitest';

import { placeKeeping } from './kept-place.js';

function storage(first: string | null = null) {
  let value = first;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

test('a place comes back to the person who was there, and to nobody else', () => {
  const kept = placeKeeping(storage());
  expect(kept.read('rina')).toBeNull();
  kept.keep('rina', 'kas');
  expect(kept.read('rina')).toBe('kas');
  expect(kept.read('budi')).toBeNull();
});

test('a browser that keeps nothing, or something unreadable, starts on the first page', () => {
  expect(placeKeeping(storage('{oops')).read('rina')).toBeNull();
  const full = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  expect(() => placeKeeping(full).keep('rina', 'kas')).not.toThrow();
});
