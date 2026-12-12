import { describe, expect, test } from 'vitest';

import { ASK_START, askReducer } from './model.js';

describe('asking for the approval PIN', () => {
  test('says there is none before a PIN is typed, when the server says so', () => {
    expect(askReducer(ASK_START, { kind: 'known', set: false })).toEqual({ kind: 'notSet' });
    expect(askReducer(ASK_START, { kind: 'known', set: true })).toBe(ASK_START);
  });

  test('a late answer never takes over a pad already typed on', () => {
    const checking = askReducer(ASK_START, { kind: 'entered', pin: '123456' });
    expect(askReducer(checking, { kind: 'known', set: false })).toBe(checking);
    const wrong = askReducer(checking, { kind: 'checked', outcome: 'wrong' });
    expect(askReducer(wrong, { kind: 'known', set: false })).toBe(wrong);
  });
});
