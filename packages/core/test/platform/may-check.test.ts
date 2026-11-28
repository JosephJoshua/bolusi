// A screen lists only the flags its reader may mark checked: never one on their own change, unless
// they are the main owner (the acknowledgement rule refuses the rest).
import { expect, test } from 'vitest';

import { AUTH_PERMISSION } from '../../src/auth/operations.js';
import { mayCheckConflict } from '../../src/platform/queries.js';

const reader = (userId: string, mainOwner = false) => ({
  userId,
  hasPermission: (id: string) => mainOwner && id === AUTH_PERMISSION.tenantConfigure,
});

test('a flag on someone else’s change, or one that names nobody, may be checked', () => {
  expect(mayCheckConflict({ authors: ['u-siti'] }, reader('u-andi'))).toBe(true);
  expect(mayCheckConflict({ authors: [] }, reader('u-andi'))).toBe(true);
});

test('a flag on one’s own change may not, but by the main owner', () => {
  expect(mayCheckConflict({ authors: ['u-maria', 'u-siti'] }, reader('u-maria'))).toBe(false);
  expect(mayCheckConflict({ authors: ['u-andi'] }, reader('u-andi', true))).toBe(true);
});
