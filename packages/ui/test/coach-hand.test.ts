// Where a lesson's hand stands on the phone (src/coach.tsx).
import { expect, test } from 'vitest';

import { handAt } from '../src/coach.js';

const layer = { width: 360, height: 780 };

test('the hand keeps clear of the next answer where another place is free', () => {
  const at = { x: 16, y: 300, width: 328, height: 48 };
  expect(handAt({ at }, layer, false).above).toBe(false);
  const next = { x: 16, y: 352, width: 328, height: 48 };
  expect(handAt({ at }, layer, false, [next]).above).toBe(true);
  // Surrounded, it stays where it usually stands.
  const all = { x: 0, y: 0, ...layer };
  expect(handAt({ at }, layer, false, [all])).toEqual(handAt({ at }, layer, false));
});
