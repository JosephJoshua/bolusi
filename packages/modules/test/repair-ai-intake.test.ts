// A new servisan Tanya AI filled in, as the intake form opens with it (src/repair/ai-intake.tsx).
import { beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { newServisanText, toldIntakeDraft, type ToldIntake } from '../src/repair/ai-intake.js';
import {
  emptyIntakeDraft,
  parseIntakeDraft,
  sameIntakeSource,
  toldPriceLeft,
  type IntakeDraft,
} from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { DEFAULT_INTAKE_OPTIONS } from '../src/repair/intake-options.js';
import { withListedLines, listedLines } from '../src/repair/listed-quote.js';
import { pickedRepairs } from '../src/repair/intake-prices.js';
import type { PriceRow } from '../src/repair/price-rows.js';

beforeAll(async () => {
  await initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const TURN = '01920000-0000-7000-8000-0000000e0001';
const screen = {
  typeId: 'screen',
  name: 'Ganti layar',
  gradeId: 'original',
  gradeName: 'Original',
};
const battery = { typeId: 'battery', name: 'Ganti baterai', gradeId: null, gradeName: null };

const told = (more: Partial<ToldIntake> = {}): ToldIntake => ({
  customerName: 'Yohana',
  customerPhone: '0812 3456 7890',
  brand: 'Samsung',
  model: 'Galaxy A14',
  color: '',
  complaint: 'Layar retak',
  repairs: [screen],
  priceRp: 450_000,
  downPaymentRp: 100_000,
  ...more,
});
const price = (repairType: string, grade: string | null, amount: number): PriceRow => ({
  id: `${repairType}-${grade ?? ''}`,
  repairType,
  grade,
  models: [{ brand: 'Samsung', model: 'Galaxy A14' }],
  listAmount: amount,
  storeAmount: null,
  amount,
  updatedAt: 0,
});
const FROM = { ticketId: TURN, turnId: TURN };
const fill = (more: Partial<ToldIntake>) =>
  toldIntakeDraft(told(more), FROM, DEFAULT_INTAKE_OPTIONS);
/** The form's lines once the price list's own are filled in, as the form does it. */
const priced = (draft: IntakeDraft, prices: readonly PriceRow[]): IntakeDraft => ({
  ...draft,
  lines: withListedLines(
    draft.lines,
    listedLines(prices, pickedRepairs(draft, DEFAULT_INTAKE_OPTIONS)),
  ),
});
const total = (draft: IntakeDraft): number =>
  draft.lines.reduce((sum, line) => sum + line.amount, 0);
const LIST = [
  price('screen', null, 500_000),
  price('screen', 'original', 600_000),
  price('battery', null, 200_000),
];

describe('a new servisan told to Tanya AI', () => {
  test('opens the form with what was told, under the answer it came from', () => {
    const intake = fill({});
    expect(intake).toMatchObject({
      ticketId: TURN,
      aiTurnId: TURN,
      customer: { kind: 'new', name: 'Yohana', phone: '0812 3456 7890' },
      device: { brand: 'Samsung', model: 'Galaxy A14', passcode: '' },
      complaint: 'Layar retak',
      repairTypes: ['screen'],
      grades: { screen: 'original' },
      downPayment: '100000',
    });
    // Kept across a restart as any intake, and carried on with when its answer is opened again.
    expect(parseIntakeDraft(JSON.parse(JSON.stringify(intake)))).toStrictEqual(intake);
    expect(sameIntakeSource(intake, fill({ priceRp: null }))).toBe(true);
    expect(sameIntakeSource(intake, emptyIntakeDraft())).toBe(false);
  });

  test('charges the told price once, whatever the price list holds', () => {
    expect(total(priced(fill({}), []))).toBe(450_000);
    expect(total(priced(fill({}), LIST))).toBe(450_000);
    expect(total(priced(fill({ priceRp: null }), LIST))).toBe(600_000);
    expect(total(priced(fill({ repairs: [], complaint: 'Mati total' }), LIST))).toBe(450_000);
  });

  test('keeps it as the grade, the phone or the repair is filled in on the form', () => {
    // No grade was said: the row for any grade, then the one picked.
    const ungraded = priced(
      fill({ repairs: [{ ...screen, gradeId: null, gradeName: null }] }),
      LIST,
    );
    const graded = priced({ ...ungraded, grades: { screen: 'original' } }, LIST);
    expect(graded.lines).toMatchObject([{ amount: 450_000, listed: 'screen|original' }]);
    // The list prices nothing until the phone's model is typed, and may read as empty again.
    const typed = priced(priced(priced(fill({}), []), LIST), []);
    expect(total(typed)).toBe(450_000);
    expect(total(priced(typed, LIST))).toBe(450_000);
    // No repair was said: the one picked takes the price.
    const picked = priced(
      { ...priced(fill({ repairs: [] }), LIST), repairTypes: ['battery'] },
      LIST,
    );
    expect(picked.lines).toMatchObject([{ amount: 450_000, listed: 'battery|' }]);
    expect(toldPriceLeft(picked)).toBeNull();
    // An amount the counter typed over it stays theirs, and the told one is said beside it.
    const raised = { ...picked, lines: [{ ...picked.lines[0]!, amount: 475_000 }] };
    expect(total(priced(raised, LIST))).toBe(475_000);
    expect(toldPriceLeft(raised)).toBe(450_000);
  });

  test('is said on the form where the list prices several repairs', () => {
    const both = priced(fill({ repairs: [screen, battery] }), LIST);
    expect(total(both)).toBe(800_000);
    expect(toldPriceLeft(both)).toBe(450_000);
    expect(toldPriceLeft(priced(fill({ priceRp: null }), LIST))).toBeNull();
  });

  test('leaves out a repair or grade the store no longer offers', () => {
    const intake = fill({
      repairs: [
        { ...screen, gradeId: 'gone' },
        { ...battery, typeId: 'gone' },
      ],
    });
    expect(intake.repairTypes).toEqual(['screen']);
    expect(intake.grades).toEqual({});
  });

  test('its card says the phone, then what else was told', () => {
    const plain = (text: string) => text.replace(/\u00a0/g, ' ');
    const { headline, lines } = newServisanText(told());
    expect(plain(headline)).toBe('Samsung Galaxy A14');
    expect(lines.map(plain)).toEqual([
      'Yohana · 0812 3456 7890',
      'Layar retak',
      'Ganti layar (Original)',
      'Harga Rp 450.000 · DP Rp 100.000',
    ]);
    const bare = newServisanText(
      told({
        brand: '',
        model: '',
        customerPhone: '',
        repairs: [],
        priceRp: null,
        downPaymentRp: null,
      }),
    );
    expect(bare).toEqual({ headline: 'Yohana', lines: ['Layar retak'] });
  });
});
