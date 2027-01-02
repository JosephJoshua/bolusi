// "Batas biaya AI" (docs/ai.md, "Budgets and models"): what AI cost the business this month against
// the main owner's one monthly limit, and where that went. Both apps draw this; the wording and the
// order live here once.
import {
  AI_LIMIT_MAX_RP,
  AI_SCAN_FEATURES,
  type AiFeature,
  type AiUsageRes,
} from '@bolusi/schemas';
import type { StaffAdminFailure } from '@bolusi/core';
import { amountDigits, formatMoney, t } from '@bolusi/i18n';

/** The share of the limit kept for reading paper (the server's rule). */
export const AI_SCAN_SHARE = 0.2;
/** Past this share of what a feature may spend it uses its cheaper models (the server's rule). */
export const AI_CHEAPER_AT = 0.8;
/** The limit when the owner set none (the server's default). */
export const AI_DEFAULT_LIMIT_RP = 500_000;

/** How the limit stands this month; `scansOnly`: only what is kept for reading paper is left. */
export type AiLimitLevel = 'ok' | 'cheaper' | 'scansOnly' | 'stopped';

/** Where the month's money went: to one store, feature or person. */
export interface AiSpendRow {
  readonly name: string;
  /** "Rp 41.000". */
  readonly spentText: string;
}

export interface AiSpendGroup {
  readonly key: 'stores' | 'features' | 'people';
  readonly title: string;
  /** Most spent first, then by name. */
  readonly rows: readonly AiSpendRow[];
}

export interface AiLimitsView {
  /** "Biaya Desember 2026": the month in the stores' time, which the limit counts. */
  readonly month: string;
  readonly limitRp: number;
  readonly spentRp: number;
  /** How much of the limit is spent, 0..1. */
  readonly share: number;
  readonly level: AiLimitLevel;
  /** "Rp 412.500": the figure the page leads with. */
  readonly usedText: string;
  /** "terpakai dari Rp 500.000 · 82%". */
  readonly ofText: string;
  /** "Rp 100.000 dari batas ini khusus untuk membaca nota dan lembar hitung." */
  readonly scansText: string;
  /** What the level means, when it is not `ok`. */
  readonly levelText: string | null;
  /** Only what cost something. */
  readonly groups: readonly AiSpendGroup[];
}

/** A feature's name as the owner knows it. */
export function aiFeatureName(feature: AiFeature): string {
  return t(`auth.aiLimits.feature.${feature}`);
}

const MONTHS = [
  'auth.aiLimits.months.jan',
  'auth.aiLimits.months.feb',
  'auth.aiLimits.months.mar',
  'auth.aiLimits.months.apr',
  'auth.aiLimits.months.may',
  'auth.aiLimits.months.jun',
  'auth.aiLimits.months.jul',
  'auth.aiLimits.months.aug',
  'auth.aiLimits.months.sep',
  'auth.aiLimits.months.oct',
  'auth.aiLimits.months.nov',
  'auth.aiLimits.months.dec',
] as const;

/** `2026-12` → "Desember 2026". */
export function aiMonthName(month: string): string {
  const [year, number] = month.split('-');
  const key = MONTHS[Number(number) - 1];
  return year === undefined || key === undefined ? month : `${t(key)} ${year}`;
}

/** `2026-11-30` → "30 November 2026", kept on one line. */
export function aiDayName(day: string): string {
  const [year, number, date] = day.split('-');
  const key = MONTHS[Number(number) - 1];
  return year === undefined || date === undefined || key === undefined
    ? day
    : `${String(Number(date))}\u00a0${t(key)}\u00a0${year}`;
}

function spendRows(
  spent: readonly { readonly name: string | null; readonly spentRp: number }[],
  unnamed = '',
): readonly AiSpendRow[] {
  return spent
    .map(({ name, spentRp }) => ({ name: name ?? unnamed, spentRp }))
    .sort((a, b) => b.spentRp - a.spentRp || a.name.localeCompare(b.name))
    .map(({ name, spentRp }) => ({ name, spentText: formatMoney(spentRp) }));
}

export function aiLimitsView(usage: AiUsageRes): AiLimitsView {
  const { limitRp, spentRp } = usage;
  const spent = limitRp === 0 ? 1 : spentRp / limitRp;
  // Everything but reading paper stops while the share kept for that is still unspent.
  const scans = usage.features
    .filter((one) => AI_SCAN_FEATURES.includes(one.feature))
    .reduce((sum, one) => sum + one.spentRp, 0);
  const forOthers = limitRp - Math.max(0, limitRp * AI_SCAN_SHARE - scans);
  const level: AiLimitLevel =
    spentRp >= limitRp
      ? 'stopped'
      : spentRp >= forOthers
        ? 'scansOnly'
        : spentRp >= forOthers * AI_CHEAPER_AT
          ? 'cheaper'
          : 'ok';
  const groups: readonly AiSpendGroup[] = [
    {
      key: 'stores',
      title: t('auth.aiLimits.stores'),
      rows: spendRows(usage.stores, t('auth.aiLimits.noStore')),
    },
    {
      key: 'features',
      title: t('auth.aiLimits.features'),
      rows: spendRows(
        usage.features.map((one) => ({ name: aiFeatureName(one.feature), spentRp: one.spentRp })),
      ),
    },
    {
      key: 'people',
      title: t('auth.aiLimits.people'),
      rows: spendRows(usage.users, t('auth.aiLimits.noPerson')),
    },
  ];
  return {
    month: t('auth.aiLimits.monthHeading', { month: aiMonthName(usage.month) }),
    limitRp,
    spentRp,
    share: Math.min(1, spent),
    level,
    usedText: formatMoney(spentRp),
    ofText: t('auth.aiLimits.ofLimit', {
      limit: formatMoney(limitRp),
      percent: Math.floor(spent * 100),
    }),
    scansText: t('auth.aiLimits.hint', {
      amount: formatMoney(Math.round(limitRp * AI_SCAN_SHARE)),
    }),
    levelText: level === 'ok' ? null : t(`auth.aiLimits.level.${level}`),
    groups: groups.filter((group) => group.rows.length > 0),
  };
}

/** Under the amount field: what leaving it empty does. */
export function aiLimitFieldHint(): string {
  return t('auth.aiLimits.empty', { amount: formatMoney(AI_DEFAULT_LIMIT_RP) });
}

/** What a save says it did; null returned the limit to its default. */
export function aiLimitSaved(monthlyRp: number | null): string {
  return t('auth.aiLimits.saved', { amount: formatMoney(monthlyRp ?? AI_DEFAULT_LIMIT_RP) });
}

/** Why the month could not be read, as the page says it. */
export function aiLimitsUnread(reason: StaffAdminFailure): string {
  return reason === 'denied' ? aiLimitsFailure(reason) : t('auth.aiLimits.loadFailed');
}

/** Why saving did not happen, as the form says it. */
export function aiLimitsFailure(reason: StaffAdminFailure): string {
  return t(`auth.aiLimits.failure.${reason}`);
}

/** The typed amount, digits only; null while empty. */
export function parseAiLimit(text: string): number | null {
  const digits = amountDigits(text);
  return digits === '' ? null : Number(digits);
}

/** Keep a keystroke only while the field still reads as an amount the server takes. */
export function acceptsAiLimitText(text: string): boolean {
  const value = parseAiLimit(text);
  return value === null || value <= AI_LIMIT_MAX_RP;
}
