// The days in the intake terms are the days the store flags an uncollected phone by (owner decision
// 2026-12-27: one number, so the printed terms change with it).
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n, setLocale } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { printSettingsForm, printSettingsInput } from '../src/repair/print-settings-form.js';
import { DEFAULT_PRINT_SETTINGS } from '../src/repair/queries.js';
import { defaultIntakeTerms, storeIntakeTerms } from '../src/repair/slip-terms.js';

beforeAll(() => {
  initI18n();
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const LINE = (days: number) =>
  `HP yang tidak diambil dalam ${String(days)} hari setelah pemberitahuan bukan tanggung jawab toko.`;

describe('the days in the intake terms', () => {
  test('the app’s own terms say the store’s number', () => {
    expect(storeIntakeTerms({ intakeTerms: null, uncollectedDays: 45 })).toContain(LINE(45));
    expect(defaultIntakeTerms(30)).toContain(LINE(30));
  });

  test('a store’s own terms keep its words, and the app’s sentence in them says its number', () => {
    const own = `Bawa nota ini.\n${LINE(30)}\nGaransi 30 hari.`;
    expect(storeIntakeTerms({ intakeTerms: own, uncollectedDays: 14 })).toBe(
      `Bawa nota ini.\n${LINE(14)}\nGaransi 30 hari.`,
    );
    const written = 'HP lewat 90 hari kami jual.';
    expect(storeIntakeTerms({ intakeTerms: written, uncollectedDays: 14 })).toBe(written);
  });

  test('terms saved in one language follow the number for whoever prints in another', () => {
    setLocale('en');
    try {
      expect(storeIntakeTerms({ intakeTerms: LINE(30), uncollectedDays: 14 })).toBe(LINE(14));
    } finally {
      setLocale('id');
    }
  });

  test('terms left as the app’s are saved as none, so they keep following the number', () => {
    const form = printSettingsForm({ ...DEFAULT_PRINT_SETTINGS, uncollectedDays: 45 });
    expect(form.intakeTerms).toContain(LINE(45));
    expect(printSettingsInput(form, 45).intakeTerms).toBeNull();
    expect(printSettingsInput({ ...form, intakeTerms: 'Bawa nota.' }, 45).intakeTerms).toBe(
      'Bawa nota.',
    );
  });
});
