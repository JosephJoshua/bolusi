import { expect, test } from 'vitest';

import { linkParts } from './links.js';

const pressed = (text: string): string[] =>
  linkParts(text).flatMap(({ text: words, link }) =>
    link === null ? [] : [`${words} > ${link.kind === 'web' ? link.url : link.number}`],
  );

test.each([
  ['0812-3456-7890', '0812-3456-7890 > 6281234567890'],
  ['+62 812 3456 7890', '+62 812 3456 7890 > 6281234567890'],
  ['+62812-3456-7890', '+62812-3456-7890 > 6281234567890'],
  ['+62 0812 3456 7890', '+62 0812 3456 7890 > 6281234567890'],
  ['62812 3456 7890', '62812 3456 7890 > 6281234567890'],
  ['62 81234567890', '62 81234567890 > 6281234567890'],
  ['0812.3456.7890', '0812.3456.7890 > 6281234567890'],
  ['081.234.567.890', '081.234.567.890 > 6281234567890'],
  ['0812\u00A03456\u00A07890', '0812\u00A03456\u00A07890 > 6281234567890'],
  ['0812 - 3456 - 7890', '0812 - 3456 - 7890 > 6281234567890'],
  ['0812–3456–7890', '0812–3456–7890 > 6281234567890'],
  ['0812 3456-7890', '0812 3456-7890 > 6281234567890'],
  ['0812-34-56-78-90', '0812-34-56-78-90 > 6281234567890'],
  ['0812 345 678 90', '0812 345 678 90 > 6281234567890'],
  ['0811234567', '0811234567 > 62811234567'],
  ['0895123456789', '0895123456789 > 62895123456789'],
  ['Hubungi Pak Yance (0812-3456-7890).', '0812-3456-7890 > 6281234567890'],
  ['WA:081234567890, ya', '081234567890 > 6281234567890'],
  ['HP.0812-3456-7890', '0812-3456-7890 > 6281234567890'],
  ['WA-081234567890', '081234567890 > 6281234567890'],
  ['Samsung A12 0812-3456-7890', '0812-3456-7890 > 6281234567890'],
  // The figure after a number is not part of it.
  ['0812-3456-7890 500.000', '0812-3456-7890 > 6281234567890'],
  ['0812 3456 7890 2 unit', '0812 3456 7890 > 6281234567890'],
  ['0812 3456 7890 10 pcs', '0812 3456 7890 > 6281234567890'],
  ['081234567890 500.000', '081234567890 > 6281234567890'],
  ['0812-3456-7890 - 500.000', '0812-3456-7890 > 6281234567890'],
  ['DP 500.000 0812-3456-7890', '0812-3456-7890 > 6281234567890'],
])('a phone number: %s', (text, expected) => {
  expect(pressed(text)).toEqual([expected]);
});

test('several numbers beside each other are each their own', () => {
  const both = ['0812-3456-7890 > 6281234567890', '0813-4444-5555 > 6281344445555'];
  for (const text of [
    '0812-3456-7890/0813-4444-5555',
    '0812-3456-7890, 0813-4444-5555',
    '0812-3456-7890,0813-4444-5555',
    '0812-3456-7890\n0813-4444-5555',
    '0812-3456-7890 0813-4444-5555',
  ]) {
    expect(pressed(text), text).toEqual(both);
  }
  expect(pressed('0812 3456 7890 0813 4444 5555')).toHaveLength(2);
});

test.each([
  // Amounts, dates and times.
  'Rp 812.345.678',
  'Rp 62.812.345.678',
  'Total 62.812.345.678',
  'Rp 0812345678',
  '08.12.2026 10.30',
  '08/12/2026',
  '08-12-2026',
  'Buka pukul 08.00-17.00',
  '081.234,50',
  // IMEI, whole and in groups.
  '356789104455660',
  '081234567890123',
  '35 0812 3456 7890',
  '35 678910 445566 0',
  '0812 3456 7890 123',
  'IMEI 0812345678901',
  'IMEI 1: 081234567890',
  'SN 081234567890',
  // Record numbers.
  'SRV-0812345678',
  'J-SRG-081234567890',
  'TG-GJ-0018',
  '081234567890-A',
  'INV/2026/081234567890',
  'nota 081234567890',
  'resi: 081234567890',
  '#081234567890',
  'JP081234567890',
  // Bank accounts.
  'BCA 0812345678',
  'BRI 0812 3456 7890',
  'rek. 0812345678',
  'No rek 0812345678',
  'rekening BNI: 0812345678',
  'Mandiri no 0812345678901',
  '0812345678 a.n. Ani Wijayanti',
  '0812345678 (BCA)',
  '1234567890',
  'No rekening bank papua 0812345678901',
  'PO 0812345678',
  'kode bayar 0812345678901',
  'no resi JNE 081234567890',
  'bayar 62 811 000 000',
  // Too short, too long, no such prefix, or not certain where it ends.
  '0812-3456',
  '0812-3456-7890-1234',
  '0842-3456-7890',
  '0812 3456 789 10',
  '8123456789',
  // A number inside an address is the address's.
  '1.0812-3456-7890',
])('no phone number: %s', (text) => {
  expect(linkParts(text)).toEqual([{ text, link: null }]);
});

test.each([
  ['https://tokopedia.com/toko/lcd-a12?ref=1&x=2#foto', undefined],
  ['http://192.168.1.1/admin', undefined],
  ['https://example.co.id:8443/x', undefined],
  ['www.sumberjaya.info', 'https://www.sumberjaya.info'],
  ['shopee.co.id/LCD-A12', 'https://shopee.co.id/LCD-A12'],
  ['wa.me/6281234567890', 'https://wa.me/6281234567890'],
  ['maps.app.goo.gl/AbC123', 'https://maps.app.goo.gl/AbC123'],
  ['s.id/bolusi', 'https://s.id/bolusi'],
  // The phone's keyboard makes the first letter a capital.
  ['Https://Shopee.co.id/a', 'https://Shopee.co.id/a'],
  ['https://id.wikipedia.org/wiki/Layar_(HP)', undefined],
])('a web address: %s', (text, url) => {
  expect(linkParts(text)).toEqual([{ text, link: { kind: 'web', url: url ?? text } }]);
});

test.each([
  ['Cek di tokopedia.com/abc.', 'tokopedia.com/abc'],
  ['Cek tokopedia.com, ya', 'tokopedia.com'],
  ['(lihat https://shopee.co.id/a)', 'https://shopee.co.id/a'],
  ['Link:https://shopee.co.id/a!', 'https://shopee.co.id/a'],
  ['"https://shopee.co.id/a"', 'https://shopee.co.id/a'],
  ['Apa ini https://shopee.co.id/a?', 'https://shopee.co.id/a'],
  ['https://shopee.co.id/a👍', 'https://shopee.co.id/a'],
  ['https://shopee.co.id/a\nbesok', 'https://shopee.co.id/a'],
])('the sentence around an address is not part of it: %s', (text, address) => {
  expect(linkParts(text).filter(({ link }) => link !== null)).toEqual([
    {
      text: address,
      link: { kind: 'web', url: /^http/.test(address) ? address : `https://${address}` },
    },
  ]);
});

test.each([
  // Every other scheme.
  'javascript:alert(1)',
  'javascript://example.com/%0aalert(1)',
  'file:///C:/Windows/System32/calc.exe',
  'ftp://example.com/a',
  'whatsapp://send?phone=62',
  'ms-settings://example.com',
  'intent://example.com#Intent;end',
  'data:text/html,<b>x</b>',
  // An address that reads as another one than it opens.
  'https://bca.co.id@example.com/masuk',
  'https://bca.co.id:rahasia@example.com',
  'https://bca.co.id\\@example.com',
  'https://bcа.co.id', // a Cyrillic а
  'bcа.co.id',
  '\u202Ehttps://example.com/moc.acb',
  'https://bca.co.id\u200B.example.com',
  'https://example.com/caf\u00E9',
  'https://\u017Facebook.com/login', // a long s, which counts as "s" where case is ignored
  'https://klikbca.com\u2215login.evil.com',
  'https://klikbca.com\u2024evil.com',
  'https://klikbca.com\u0338evil.com',
  // No address at all.
  'ani@gmail.com',
  'ani.wijayanti@toko.co.id',
  'Sudah selesai.Nanti saya antar',
  'nota.pdf',
  'v1.2.3',
  'v1.2.app',
  'Rp50.000.id',
  '11.gl',
  'LCD 6.1 inci',
  'https://',
  'http://localhost',
  'dll...',
  'www.',
])('no web address: %s', (text) => {
  expect(linkParts(text)).toEqual([{ text, link: null }]);
});

test('an address holding a number is one address, and the parts joined are the words', () => {
  const text = 'Halo, wa.me/6281234567890 atau 0812-3456-7890 ya';
  expect(linkParts(text).map((part) => part.link?.kind ?? null)).toEqual([
    null,
    'web',
    null,
    'phone',
    null,
  ]);
  expect(
    linkParts(text)
      .map((part) => part.text)
      .join(''),
  ).toBe(text);
  expect(linkParts('')).toEqual([{ text: '', link: null }]);
});

test('a long message of nearly numbers and addresses is read at once', () => {
  const started = performance.now();
  for (const piece of ['0812 ', '62.', 'a.', 'a-', '+62', 'www.', 'https://a.', '08123456789 1 ']) {
    linkParts(piece.repeat(4000 / piece.length));
  }
  linkParts(`https://example.com/${')'.repeat(4000)}`);
  expect(performance.now() - started).toBeLessThan(500);
});
