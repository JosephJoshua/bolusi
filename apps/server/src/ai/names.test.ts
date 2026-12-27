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

test('a name is hidden only where it stands whole, whatever a customer calls themselves', () => {
  const names = new NameBook();
  for (const name of ['Maria Kambu', 'P', '1', '.', '450', 'Ani', '0812-9876-5432', 'A.B+C']) {
    names.mark(name);
  }
  expect(names.hide('Maria Kambu: Rp 450.000. P1 ok, bukan Rani')).toBe(
    '[[P1]]: Rp 450.000. P1 ok, bukan Rani',
  );
  expect(names.hide('Ani, 0812-9876-5432, A.B+C')).toBe('[[P6]], [[P7]], [[P8]]');
  expect(names.hide('[[P1]] dan Ani')).toBe('[[P1]] dan [[P6]]');
  // On its own it can only be the customer.
  expect(names.hide('P')).toBe('[[P2]]');
});

test('a mark still being written is held back', () => {
  const names = new NameBook({ P12: 'Maria' });
  for (const soFar of ['Punya [', 'Punya [[', 'Punya [[P1', 'Punya [[P12]']) {
    expect(names.revealSoFar(soFar)).toBe('Punya ');
  }
  expect(names.revealSoFar('Punya [[P12]]')).toBe('Punya Maria');
});

test('in what somebody typed, a customer is a mark in any case, whole or a part, and so is a number', () => {
  const names = new NameBook();
  names.mark('Maria Kambu');
  const typed = 'titipan MARIA kambu, telp 0812-3456-7890, rek 1234567890, harga 1.250.000, 2 unit';
  const read = names.hideTyped(typed, ['Maria Kambu']);
  expect(read).not.toMatch(/maria|kambu|3456/i);
  expect(read).toContain('harga 1.250.000, 2 unit');
  expect(names.reveal(read)).toBe(typed);
  expect(names.hideTyped('kata maria besok', ['Maria Kambu'])).not.toContain('maria');
  // What a shop is called by is no name.
  expect(names.hideTyped('beli di toko itu', ['Toko Jaya'])).toBe('beli di toko itu');
});
