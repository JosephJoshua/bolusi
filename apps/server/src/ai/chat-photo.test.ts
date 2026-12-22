import { expect, test } from 'vitest';

import { chatPhotoRequest, CHAT_PHOTO_TEXT_MAX, parseChatPhoto } from './chat-photo.js';

const said = (text: string, identityCard = false) =>
  parseChatPhoto(JSON.stringify({ identityCard, text }));

test.each([
  'Nota NT-0412, total Rp 3.720.000, 22 Des 2026.',
  'Nota INV-20261222-001',
  'LCD 150.000 200.000 350.000',
  'Nota 22-12-2026 14:05',
  '22/12/2026 total 3.720.000 100.000',
])('what a photo is looked for by is kept: %s', (text) => {
  expect(said(text)).toBe(text);
});

test.each([
  '1234567890',
  '9171 0112 3456 0001',
  '1234  5678\n9012 3456',
  '1234/5678/9012',
  '0123.456.789.012',
  'NIK-9171011203900001',
])('an account or identity number is not: %s', (text) => {
  expect(said(`Ke ${text}`)).not.toMatch(/\d/);
});

test('of an identity card only that it is one is kept', () => {
  expect(said('KTP atas nama Contoh, lahir 12-03-1990', true)).toBe(
    'Foto kartu identitas (KTP, SIM, KK atau paspor).',
  );
});

test('it is one short line, and anything else is no answer', () => {
  expect(said('LCD\n  retak\u0000 ')).toBe('LCD retak');
  expect(said('a'.repeat(2_000))).toHaveLength(CHAT_PHOTO_TEXT_MAX);
  expect(() => parseChatPhoto('LCD retak')).toThrow(/JSON/);
  expect(() => parseChatPhoto('{"isi":1}')).toThrow(/text/);
});

test('it goes out on a paid key only', () => {
  const photo = { kind: 'image', mimeType: 'image/jpeg', base64: '' } as const;
  expect(chatPhotoRequest(photo).paidOnly).toBe(true);
});
