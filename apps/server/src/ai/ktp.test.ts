// What a model's KTP reply becomes (ai/ktp.ts).
import { expect, test } from 'vitest';

import { ktpRequest } from './ktp.js';

const request = ktpRequest({ mimeType: 'image/jpeg', image: 'AAAA' });
const parse = (reply: unknown) =>
  request.parse(typeof reply === 'string' ? reply : JSON.stringify(reply), []);

test('the NIK and name are taken as printed, and a number no KTP carries is left out', () => {
  expect(parse({ nik: '9271 0112 0390 0001', name: ' YOHANIS  CONTOH ' })).toEqual({
    nik: '9271011203900001',
    name: 'YOHANIS CONTOH',
  });
  expect(parse({ nik: '9271013203900001', name: null })).toEqual({ nik: null, name: null });
});

test('an unusable reply fails without quoting the card, since failures are logged', () => {
  const said = (() => {
    try {
      parse('NIK 9271011203900001 YOHANIS');
      return '';
    } catch (error) {
      return (error as Error).message;
    }
  })();
  expect(said).not.toBe('');
  expect(said).not.toMatch(/9271|YOHANIS/);
});

test('the picture goes only to a paid key', () => {
  expect(request.paidOnly).toBe(true);
});
