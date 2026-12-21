import { expect, test } from 'vitest';

import { NameBook } from './names.js';

test('a customer keeps one mark through a conversation, and people read the name', () => {
  const names = new NameBook({ P1: 'Maria' });
  expect(names.mark('Maria Kambu')).toBe('[[P2]]');
  expect(names.mark(' Maria ')).toBe('[[P1]]');
  expect(names.mark(' ')).toBeNull();
  expect(names.reveal('[[P2]] dan [[P1]], bukan [[P9]].')).toBe('Maria Kambu dan Maria, bukan .');
  expect(names.hide('Maria Kambu dan Maria')).toBe('[[P2]] dan [[P1]]');
  expect(new NameBook(names.toJSON()).mark('Maria Kambu')).toBe('[[P2]]');
});

test('a mark still being written is held back', () => {
  const names = new NameBook({ P12: 'Maria' });
  for (const soFar of ['Punya [', 'Punya [[', 'Punya [[P1', 'Punya [[P12]']) {
    expect(names.revealSoFar(soFar)).toBe('Punya ');
  }
  expect(names.revealSoFar('Punya [[P12]]')).toBe('Punya Maria');
});
