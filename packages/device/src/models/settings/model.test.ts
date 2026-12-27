import {
  DEFAULT_LOCALE,
  initI18n,
  LOCALES,
  SELECTABLE_LOCALES,
  t,
  type TranslationKey,
} from '@bolusi/i18n';
import { describe, expect, test } from 'vitest';

import { categoryNameKey, localeNameKey, localeOptions, MUTABLE_PUSH_CATEGORIES } from './model.js';

initI18n({ locale: 'id' });

describe('the language toggle offers exactly id/en — `zh` is absent (07-i18n §1)', () => {
  test('the options are id and en', () => {
    expect([...localeOptions].sort()).toEqual(['en', 'id']);
  });

  test('`zh` is NOT offered, even though it exists in the locale model', () => {
    // zh is scaffolded in the type + fallback chain but has no catalog in v0. Offering it would
    // render raw key names — and the user who picked it could not read their way back here.
    expect(localeOptions).not.toContain('zh');
    expect(LOCALES).toContain('zh');
  });

  test('the options ARE `SELECTABLE_LOCALES` — this screen curates no list of its own', () => {
    // The guard that matters (CLAUDE.md §2.8): when zh becomes selectable in V2 it must arrive by
    // changing 07-i18n's constant, not by remembering to edit a screen. Asserting identity with the
    // constant is what makes a hand-rolled `['id','en']` here fail.
    expect(localeOptions).toBe(SELECTABLE_LOCALES);
  });

  test('id is the default — Indonesian-first is the product, not a fallback', () => {
    expect(DEFAULT_LOCALE).toBe('id');
    expect(localeOptions[0]).toBe('id');
  });

  test('each option renders through a catalog key, never a hardcoded language name', () => {
    expect(localeNameKey('id')).toBe('core.language.id');
    expect(localeNameKey('en')).toBe('core.language.en');
  });
});

describe('one mute toggle per api/04-push §3 VISIBLE category', () => {
  test('the categories are exactly conflict, device and the evening summary', () => {
    expect([...MUTABLE_PUSH_CATEGORIES]).toEqual([
      'conflict',
      'device',
      'summary',
      'approval',
      'part',
      'price',
      'work',
      'goods',
      'order',
      'booking',
      'reorder',
      'ahead',
      'messages',
      'chat',
      'reminder',
    ]);
  });

  test('`sync` has no toggle — it is data-only, so a switch would do nothing (§3)', () => {
    // §3's table: sync's "Visible notification" column is "No". A mute toggle for a category that
    // never shows a notification is a control that lies about having an effect.
    expect(MUTABLE_PUSH_CATEGORIES as readonly string[]).not.toContain('sync');
  });

  test('every category resolves a name key (T-14 denominator)', () => {
    let covered = 0;
    for (const category of MUTABLE_PUSH_CATEGORIES) {
      expect(() => t(categoryNameKey(category) as TranslationKey)).not.toThrow();
      expect(t(categoryNameKey(category) as TranslationKey)).not.toMatch(/^(push|core)\./);
      covered += 1;
    }
    expect(covered).toBe(MUTABLE_PUSH_CATEGORIES.length);
    expect(covered).toBeGreaterThan(0);
  });
});
