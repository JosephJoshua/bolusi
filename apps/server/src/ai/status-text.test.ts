// The status page explanation's own rules (docs/ai.md): what the model is given, and what of its
// answer may be shown to a customer.
import type { StatusNoteSource } from '@bolusi/modules/repair';
import { expect, test } from 'vitest';

import {
  checkStatusText,
  STATUS_TEXT_MAX,
  statusTextHash,
  statusTextRequest,
} from './status-text.js';

const SOURCE: StatusNoteSource = {
  step: 'waiting_for_parts',
  device: 'Samsung Galaxy A14',
  repairs: ['screen'],
  note: 'lcd kosong di sinar jaya, pesan jkt. hub 0812-3456-7890 kalau datang',
  part: 'LCD Galaxy A14 ori',
};

test('the model gets the note, the phone and the part, and no long number', () => {
  const request = statusTextRequest(SOURCE);
  const part = request.messages[0]!.parts[0]!;
  const text = part.kind === 'text' ? part.text : '';
  expect(text).toContain('The repair is waiting for a part.');
  expect(text).toContain('Phone: Samsung Galaxy A14');
  expect(text).toContain('Part awaited: LCD Galaxy A14 ori');
  expect(text).toContain('lcd kosong di sinar jaya');
  expect(text).not.toContain('0812');
  expect(text).not.toContain('7890');
});

test('a plain explanation is shown as written, on one line', () => {
  expect(checkStatusText(' Layar HP Anda perlu diganti.\nSparepartnya sedang dipesan. ')).toBe(
    'Layar HP Anda perlu diganti. Sparepartnya sedang dipesan.',
  );
});

test('nothing fit to tell the customer shows nothing', () => {
  expect(checkStatusText('-')).toBeNull();
});

test.each([
  'Biaya ganti layar Rp 450.000.',
  'Layar diganti, biayanya 450rb.',
  'Ongkosnya 1,2 juta.',
  'Harga sparepart 450.000.',
  'Sparepart datang besok.',
  'HP Anda selesai dalam 3 hari.',
  'HP Anda segera selesai.',
  'Sparepart tiba hari Senin.',
  'HP Anda pasti normal kembali.',
  'Perbaikan ini dijamin awet.',
  'x'.repeat(STATUS_TEXT_MAX + 1),
])('money, a time or a promise is never shown: %s', (reply) => {
  expect(checkStatusText(reply)).toBeNull();
});

test('an empty reply is no answer, so another model is tried', () => {
  expect(() => checkStatusText('  \n ')).toThrow();
});

test('a changed note is a new writing; the same note is not', () => {
  expect(statusTextHash({ ...SOURCE })).toBe(statusTextHash(SOURCE));
  expect(statusTextHash({ ...SOURCE, note: 'lcd datang' })).not.toBe(statusTextHash(SOURCE));
  expect(statusTextHash({ ...SOURCE, step: 'repaired' })).not.toBe(statusTextHash(SOURCE));
});
