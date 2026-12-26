// The words the PC's core process says itself, before the window: it registers its own catalogs.
import { refusedTransferSubject } from '@bolusi/modules/inventory';
import { tm } from '@bolusi/modules/money';
import { refusedBillSubject } from '@bolusi/modules/purchasing';
import { beforeAll, expect, it } from 'vitest';

import { initCoreI18n } from '../src/core/i18n.js';

beforeAll(initCoreI18n);

it('names a refused stock or supplier change in the core’s own words', () => {
  expect(refusedTransferSubject('TR-K7Q-0018')).toBe('Kiriman TR-K7Q-0018');
  expect(refusedBillSubject('B-K7Q-0003')).toContain('B-K7Q-0003');
});

it('names the built-in cost categories for Laporan as Kas does', () => {
  expect(tm('money.category.transport')).toBe('Bensin & transportasi');
});
