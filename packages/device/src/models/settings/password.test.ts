import { describe, expect, it } from 'vitest';

import { passwordProblems } from './password.js';

describe('passwordProblems', () => {
  it('takes a new password of ten characters typed twice', () => {
    expect(
      passwordProblems({
        current: 'lama-sekali-1',
        next: 'baru-sekali-2',
        repeat: 'baru-sekali-2',
      }),
    ).toEqual({});
  });

  it('names what is wrong with each field', () => {
    expect(passwordProblems({ current: '', next: 'pendek', repeat: 'lain' })).toEqual({
      current: 'currentMissing',
      next: 'tooShort',
      repeat: 'mismatch',
    });
    expect(
      passwordProblems({ current: 'x', next: 'a'.repeat(129), repeat: 'a'.repeat(129) }),
    ).toEqual({ next: 'tooLong' });
  });

  it('refuses the current password as the new one', () => {
    expect(
      passwordProblems({
        current: 'sama-persis-1',
        next: 'sama-persis-1',
        repeat: 'sama-persis-1',
      }),
    ).toEqual({ next: 'unchanged' });
  });
});
