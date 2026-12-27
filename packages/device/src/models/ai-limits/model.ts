// "Batas biaya AI" (docs/ai.md, "Budgets and models"): what AI cost this month against the owner's
// monthly limits, for the business, each store, each feature and each person. Both apps draw these
// rows; the wording, the order and the change sent to the server live here once.
import {
  AI_FEATURES,
  AI_LIMIT_MAX_RP,
  type AiFeature,
  type AiUsageRes,
  type PutAiLimitReq,
} from '@bolusi/schemas';
import type { StaffAdminFailure } from '@bolusi/core';
import { amountDigits, formatMoney, t } from '@bolusi/i18n';

/** Past this share of a limit the features use their cheaper models (the server's rule). */
export const AI_CHEAPER_AT = 0.8;
/** The business's limit when the owner set none (the server's default). */
export const AI_DEFAULT_BUSINESS_RP = 500_000;

export type AiLimitScope = PutAiLimitReq['scope'];

/** How a limit stands this month. */
export type AiLimitLevel = 'ok' | 'cheaper' | 'stopped';

/** One thing a limit can be set on, as a row shows it. */
export interface AiLimitRow {
  /** Unique across the page: `scope:id`. */
  readonly key: string;
  readonly scope: AiLimitScope;
  /** The store, feature or person; '' for the business. */
  readonly scopeId: string;
  readonly name: string;
  readonly spentRp: number;
  /** Null: no limit of its own; it spends under the business's. */
  readonly limitRp: number | null;
  /** How much of its limit is spent, 0..1; null with no limit of its own. */
  readonly share: number | null;
  readonly level: AiLimitLevel;
  /** "Rp 412.500": the figure the row leads with. */
  readonly usedText: string;
  /** "terpakai dari Rp 500.000 · 82%", or "terpakai · tanpa batas sendiri". */
  readonly ofText: string;
  /** What the limit is called as a title: "Batas Toko Sentani", "Batas seluruh usaha". */
  readonly title: string;
  /** What the level means, when it is not `ok`. */
  readonly levelText: string | null;
}

export interface AiLimitsView {
  /** "Biaya Desember 2026": the month in the stores' time, which the limits count. */
  readonly month: string;
  /** Absent for someone who sets limits only at some stores. */
  readonly business: AiLimitRow | null;
  readonly stores: readonly AiLimitRow[];
  readonly features: readonly AiLimitRow[];
  /** Most spent first, then by name. */
  readonly people: readonly AiLimitRow[];
}

function row(
  scope: AiLimitScope,
  scopeId: string,
  name: string,
  spend: { readonly spentRp: number; readonly limitRp: number | null },
): AiLimitRow {
  const { spentRp, limitRp } = spend;
  const share = limitRp === null ? null : limitRp === 0 ? 1 : Math.min(1, spentRp / limitRp);
  const level: AiLimitLevel =
    limitRp === null
      ? 'ok'
      : spentRp >= limitRp
        ? 'stopped'
        : spentRp >= limitRp * AI_CHEAPER_AT
          ? 'cheaper'
          : 'ok';
  return {
    key: `${scope}:${scopeId}`,
    scope,
    scopeId,
    name,
    spentRp,
    limitRp,
    share,
    level,
    usedText: formatMoney(spentRp),
    ofText:
      limitRp === null || share === null
        ? t('auth.aiLimits.unlimited')
        : t('auth.aiLimits.ofLimit', {
            limit: formatMoney(limitRp),
            percent: Math.floor((limitRp === 0 ? 1 : spentRp / limitRp) * 100),
          }),
    title:
      scope === 'business'
        ? t('auth.aiLimits.businessTitle')
        : t('auth.aiLimits.editTitle', { name }),
    levelText: level === 'ok' ? null : t(`auth.aiLimits.level.${level}`),
  };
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

export function aiLimitsView(usage: AiUsageRes): AiLimitsView {
  const features = new Map((usage.features ?? []).map((one) => [one.feature, one]));
  return {
    month: t('auth.aiLimits.monthHeading', { month: aiMonthName(usage.month) }),
    business:
      usage.business === undefined
        ? null
        : row('business', '', t('auth.aiLimits.business'), usage.business),
    stores: usage.stores.map((store) => row('store', store.storeId, store.name, store)),
    features:
      usage.features === undefined
        ? []
        : AI_FEATURES.flatMap((feature) => {
            const spend = features.get(feature);
            return spend === undefined
              ? []
              : [row('feature', feature, aiFeatureName(feature), spend)];
          }),
    people: [...(usage.users ?? [])]
      .sort((a, b) => b.spentRp - a.spentRp || a.name.localeCompare(b.name))
      .map((person) => row('user', person.userId, person.name, person)),
  };
}

/** The change a save sends; null removes the row's own limit (the business's returns to its default). */
export function aiLimitChange(target: AiLimitRow, monthlyRp: number | null): PutAiLimitReq {
  if (target.scope === 'business') return { scope: 'business', monthlyRp };
  if (target.scope === 'feature') {
    return { scope: 'feature', scopeId: target.scopeId as AiFeature, monthlyRp };
  }
  return { scope: target.scope, scopeId: target.scopeId, monthlyRp };
}

/** Under the amount field: what leaving it empty means for this row. */
export function aiLimitFieldHint(target: AiLimitRow): string {
  return target.scope === 'business'
    ? t('auth.aiLimits.emptyBusiness', { amount: formatMoney(AI_DEFAULT_BUSINESS_RP) })
    : t('auth.aiLimits.emptyOwn');
}

/** Why reading or saving did not happen, as the page says it. */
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
