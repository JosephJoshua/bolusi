// The terms a store prints on its slips. The app's own intake terms say after how many days a phone
// nobody collected is no longer the store's, which is the number the store flags such a phone by
// (setUncollectedDays): one number, so what the customer signs is what the store goes by.
import { getI18nInstance, LOCALES } from '@bolusi/i18n';

import { tn, type RepairKey } from './i18n.js';
import type { PrintSettings } from './queries.js';

/** Stands in for the number while the app's sentence is taken apart. */
const NUMBER = '\u0000';

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const uncollectedTerm = (days: number | string): string =>
  tn('repair.slip.terms.uncollected', { days });

/** The app's own intake terms, for a store that flags a phone after `days`. */
export const defaultIntakeTerms = (days: number): string =>
  tn('repair.slip.terms.intake', { uncollected: uncollectedTerm(days) });

/**
 * The intake terms a store prints: its own, or the app's. Where its own keep the app's sentence on
 * an uncollected phone, that sentence says the store's number too; what it wrote itself stays.
 */
export function storeIntakeTerms({
  intakeTerms,
  uncollectedDays,
}: Pick<PrintSettings, 'intakeTerms' | 'uncollectedDays'>): string {
  if (intakeTerms === null) return defaultIntakeTerms(uncollectedDays);
  return LOCALES.reduce((terms, lng) => {
    // Saved in the language of whoever saved it, not of whoever prints it.
    const inLanguage = getI18nInstance().getFixedT(lng) as (
      key: RepairKey,
      values: { readonly days: string },
    ) => string;
    const [before = '', after = ''] = inLanguage('repair.slip.terms.uncollected', {
      days: NUMBER,
    }).split(NUMBER);
    return terms.replace(
      new RegExp(`${escaped(before)}\\d+${escaped(after)}`, 'g'),
      () => `${before}${String(uncollectedDays)}${after}`,
    );
  }, intakeTerms);
}

/** Whether terms hold the app's sentence on an uncollected phone, whose number is the store's. */
export const saysUncollectedDays = (intakeTerms: string): boolean =>
  storeIntakeTerms({ intakeTerms, uncollectedDays: 0 }) !==
  storeIntakeTerms({ intakeTerms, uncollectedDays: 1 });
