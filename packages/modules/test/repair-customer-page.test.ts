// What the customer's status page says for the states that used to mislead.
import { initI18n } from '@bolusi/i18n';
import type { PublicRepairStatus } from '@bolusi/schemas';
import { beforeAll, describe, expect, test } from 'vitest';

import { customerPageView } from '../src/repair/customer-page.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { storeWhatsAppNumber } from '../src/shared/whatsapp.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const NOW = Date.UTC(2026, 9, 28, 3);
const RISE = { lineId: 'l1', description: 'Baterai', amount: 250_000, customerAnswers: true };
const STATUS: PublicRepairStatus = {
  store: { name: 'Bolusi Cell', address: '', phone: '0812-0000-1234' },
  ticketNumber: 'K7Q-0042',
  device: 'Samsung Galaxy A14',
  status: 'in_repair',
  steps: [{ step: 'received', at: NOW - 1 }],
  estimatedReadyAt: null,
  money: { total: 650_000, paid: 0 },
  pendingPrices: [],
  repairTypes: [],
  returnedAt: null,
  updatedAt: NOW,
};
const view = (over: Partial<PublicRepairStatus>) => customerPageView({ ...STATUS, ...over }, NOW);

describe('the customer page', () => {
  test('gives the reason a phone could not be repaired, and none it does not know', () => {
    const reason = (unrepairableReason: unknown) =>
      view({ status: 'unrepairable', unrepairableReason } as Partial<PublicRepairStatus>).reason;
    expect(reason('water')).toMatch(/^Alasan: ./);
    expect(reason('other')).toMatch(/^Alasan: ./);
    expect(reason(undefined)).toBeNull();
    expect(reason('burned')).toBeNull();
    expect(view({ status: 'repaired', unrepairableReason: 'water' }).reason).toBeNull();
  });

  test('a repaired phone with a price open is not ready to collect', () => {
    expect(view({ status: 'repaired' }).status).toBe('Siap diambil');
    const waiting = view({
      status: 'repaired',
      steps: [{ step: 'repaired', at: NOW }],
      pendingPrices: [RISE],
    });
    expect(waiting.status).toBe('Selesai diperbaiki');
    expect(JSON.stringify(waiting.steps)).not.toContain('Siap diambil');
    expect(waiting.statusHint).toBe(
      'HP bisa diambil setelah perubahan harga di bawah ini disepakati.',
    );
  });

  test('a phone to ask the store about first is not said to be ready, nor why', () => {
    const steps = [{ step: 'repaired' as const, at: NOW }];
    const held = view({ status: 'repaired', steps, contactFirst: true });
    expect(held).toMatchObject({
      status: 'Selesai diperbaiki',
      statusHint: 'Mohon hubungi toko sebelum datang.',
    });
    expect(JSON.stringify(held.steps)).not.toContain('Siap diambil');
    expect(view({ status: 'cancelled', contactFirst: true }).statusHint).toBe(held.statusHint);
  });

  test('a phone back under its warranty is followed on the claim’s page', () => {
    const home = { status: 'returned' as const, returnedAt: NOW };
    expect(view(home).claimPath).toBeNull();
    expect(view({ ...home, claimCode: 'K7M2Q9XA4BRS' }).claimPath).toBe('/c/K7M2Q9XA4BRS');
  });

  test('a phone handed over again reads the day it last went home', () => {
    const steps = [{ step: 'returned' as const, at: NOW }];
    expect(view({ status: 'returned', steps, returnedAt: NOW - 5 * 86_400_000 }).statusHint).toBe(
      'Diambil 28/10/2026',
    );
  });

  test('an estimate holds through its own day and then says it has passed', () => {
    expect(view({ estimatedReadyAt: NOW - 3_600_000 }).statusHint).toMatch(
      /^Estimasi selesai [^ ]+$/,
    );
    expect(view({ estimatedReadyAt: NOW - 86_400_000 }).statusHint).toContain('sudah lewat');
  });

  test('a claim is named one', () => {
    expect(view({ warrantyClaim: true }).claim).toBe('Klaim garansi');
    expect(view({}).claim).toBeNull();
  });

  test('chats with the first number a store typed', () => {
    expect(storeWhatsAppNumber('0812-0000-1234 / 0813-0000-5678')).toBe('6281200001234');
    expect(storeWhatsAppNumber('0812 0000 1234 atau 0813 0000 5678')).toBe('6281200001234');
    expect(storeWhatsAppNumber('0812 0000 1234 0813 0000 5678')).toBe('6281200001234');
    expect(storeWhatsAppNumber('+62 812 0000 1234')).toBe('6281200001234');
    expect(storeWhatsAppNumber('-')).toBeNull();
    const chat = view({
      store: { ...STATUS.store, phone: '0812-0000-1234 / 0813-0000-5678' },
    });
    expect(JSON.stringify(chat)).toContain('wa.me/6281200001234');
  });
});
