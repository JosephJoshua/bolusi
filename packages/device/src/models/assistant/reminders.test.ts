import { initI18n } from '@bolusi/i18n';
import { nextReminderAt, type ReminderDraft, type ReminderWhen } from '@bolusi/schemas';
import { beforeAll, describe, expect, it } from 'vitest';

import { assistantReminders, reminderCard, reminderWhen } from './reminders.js';

beforeAll(async () => {
  await initI18n({ locale: 'id' });
});

const plain = (text: string): string => text.replaceAll('\u00a0', ' ');
/** Tuesday 22 December 2026, 14.00 WIT. */
const NOW = Date.parse('2026-12-22T05:00:00Z');

describe('when a reminder is told, in words', () => {
  it.each<[ReminderWhen, string]>([
    [{ on: 'once', day: '2026-12-28', at: '08:05' }, 'Senin, 28 Desember 2026 pukul 08.05'],
    [{ on: 'day', at: '20:00' }, 'Setiap hari pukul 20.00'],
    [{ on: 'week', days: [1], at: '08:00' }, 'Setiap Senin pukul 08.00'],
    [{ on: 'week', days: [0, 4, 1], at: '08:00' }, 'Setiap Senin, Kamis, dan Minggu pukul 08.00'],
    [
      { on: 'week', days: [1, 2, 3, 4, 5, 6], at: '08:00' },
      'Setiap hari kecuali Minggu, pukul 08.00',
    ],
    [{ on: 'month', date: 5, at: '09:00' }, 'Setiap tanggal 5 pukul 09.00'],
    [{ on: 'month', date: 31, at: '09:00' }, 'Setiap akhir bulan pukul 09.00'],
    [{ on: 'record', record: 'cashDifference' }, 'Setiap ada selisih Kas'],
    [
      { on: 'record', record: 'refund', fromRp: 500_000 },
      'Setiap ada pengembalian dana Rp 500.000 atau lebih',
    ],
    [
      {
        on: 'figure',
        measure: 'inventory.stock',
        filter: { part: 'LCD A15' },
        over: 'now',
        is: 'atMost',
        value: 2,
      },
      'Saat stok barang LCD A15 tinggal 2 atau kurang',
    ],
    [
      { on: 'figure', measure: 'money.payments', over: 'day', is: 'atLeast', value: 5_000_000 },
      'Saat pembayaran masuk dalam sehari mencapai Rp 5.000.000 atau lebih',
    ],
  ])('%j', (when, words) => {
    expect(plain(reminderWhen(when))).toBe(words);
  });
});

describe('the list', () => {
  const base = {
    id: '01920000-0000-7000-8000-000000000001',
    turnId: '01920000-0000-7000-8000-000000000002',
    title: 'Omset',
    replaces: [],
    ask: null,
    stores: null,
    last: null,
  };
  const listed = (when: ReminderWhen, active: boolean) =>
    assistantReminders(
      { reminders: [{ ...base, when, active, nextAt: nextReminderAt(when, NOW) }] },
      NOW,
    )[0]!;

  it('says the next time of one that is on, and the hours news is told in', () => {
    expect(plain(listed({ on: 'day', at: '08:00' }, true).next ?? '')).toBe(
      'Berikutnya besok 08.00',
    );
    expect(listed({ on: 'record', record: 'cost' }, true).next).toBe('Dikabari pukul 08.00–22.00');
    expect(listed({ on: 'day', at: '08:00' }, false).next).toBeNull();
  });

  it('cannot switch on again one whose only time is past', () => {
    expect(listed({ on: 'once', day: '2026-12-21', at: '08:00' }, false).over).toBe(true);
    expect(listed({ on: 'once', day: '2026-12-23', at: '08:00' }, false).over).toBe(false);
    expect(listed({ on: 'day', at: '08:00' }, false).over).toBe(false);
  });
});

describe('the card under an answer', () => {
  const draft: ReminderDraft = {
    kind: 'assistant.reminder',
    title: 'Omset minggu lalu',
    when: { on: 'week', days: [1], at: '08:00' },
    ask: 'Berapa omset minggu lalu?',
    stores: null,
  };
  const on = { active: true, over: false, next: 'Berikutnya Senin', last: null };

  it('waits for its button, then says it is on', () => {
    expect(reminderCard(draft, null, undefined, NOW)).toMatchObject({
      title: 'Pengingat · belum aktif',
      lines: ['Setiap Senin pukul 08.00', 'Menjawab: “Berapa omset minggu lalu?”'],
      place: 'Hanya Anda yang dikabari',
      action: 'Aktifkan',
      outcome: null,
    });
    expect(reminderCard(draft, on, undefined, NOW)).toMatchObject({
      action: null,
      lines: [expect.anything(), expect.anything(), 'Berikutnya Senin'],
      outcome: { said: 'Aktif', tone: 'success', listed: true },
    });
  });

  it('offers nothing while the list is on its way, and the button when it could not be read', () => {
    expect(reminderCard(draft, 'reading', undefined, NOW)).toMatchObject({
      title: 'Pengingat',
      action: null,
      outcome: null,
    });
    expect(reminderCard(draft, 'unread', undefined, NOW)).toMatchObject({
      title: 'Pengingat',
      action: 'Aktifkan',
    });
  });

  it('says when another took its place, and when its time went by untold', () => {
    expect(reminderCard(draft, 'replaced', undefined, NOW)).toMatchObject({
      action: null,
      outcome: { said: 'Sudah diganti', listed: true },
    });
    const over = { active: false, over: true, next: null, last: null };
    expect(reminderCard(draft, over, undefined, NOW).outcome?.said).toBe('Waktunya sudah lewat');
  });

  it('says it changes one that is already on', () => {
    const instead = '01920000-0000-7000-8000-000000000001';
    expect(reminderCard({ ...draft, instead }, null, undefined, NOW).action).toBe(
      'Simpan perubahan',
    );
  });

  it('offers no button once corrected or past, but one that is on stays on', () => {
    expect(reminderCard(draft, null, 'corrected', NOW).action).toBeNull();
    expect(reminderCard(draft, on, 'corrected', NOW).outcome?.tone).toBe('success');
    expect(reminderCard(draft, null, 'dropped', NOW)).toMatchObject({
      action: null,
      outcome: { said: 'Tidak jadi digunakan.' },
    });
    const past: ReminderDraft = { ...draft, when: { on: 'once', day: '2026-12-21', at: '08:00' } };
    expect(reminderCard(past, null, undefined, NOW)).toMatchObject({
      action: null,
      outcome: { said: 'Waktunya sudah lewat', listed: false },
    });
  });
});
