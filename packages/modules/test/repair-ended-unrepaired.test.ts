// A phone that went home unrepaired says so beside "Sudah diambil", and a work photo taken again
// takes the place of the one before it.
import { expect, test } from 'vitest';

import type { MediaRef } from '@bolusi/schemas';

import { endedUnrepaired } from '../src/repair/flows.js';
import { withPhotoAt } from '../src/repair/work-steps.js';

test.each([
  ['cancelled', 'returned', null, 'cancelled'],
  ['cancelled', 'released', null, 'cancelled'],
  ['cancelled', 'returned', 'board', 'unrepairable'],
  ['cancelled', 'in_store', null, null],
  ['cancelled', 'lost', null, null],
  ['repaired', 'returned', null, null],
] as const)('%s, %s, %s ends as %s', (outcome, location, unrepairableReason, ended) => {
  expect(endedUnrepaired({ outcome, location, unrepairableReason })).toBe(ended);
});

test('a photo taken again replaces its own; a new one goes last', () => {
  const photo = (mediaId: string) => ({ mediaId }) as MediaRef;
  const photos = [photo('a'), photo('b')];
  expect(withPhotoAt(photos, 0, photo('c')).map((p) => p.mediaId)).toStrictEqual(['c', 'b']);
  expect(withPhotoAt(photos, 2, photo('c')).map((p) => p.mediaId)).toStrictEqual(['a', 'b', 'c']);
});
