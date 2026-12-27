import { expect, test } from 'vitest';

import { idleLockChoices } from './idle-lock.js';

test('offers four times, with the usual one marked', () => {
  const choices = idleLockChoices(300);
  expect(choices.map((one) => one.seconds)).toEqual([60, 300, 900, 1800]);
  expect(choices.filter((one) => one.detail !== undefined).map((one) => one.seconds)).toEqual([
    300,
  ]);
});

test('keeps a time set some other way among the choices', () => {
  expect(idleLockChoices(600).map((one) => one.seconds)).toEqual([60, 300, 600, 900, 1800]);
});
