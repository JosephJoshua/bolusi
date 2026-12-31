// "Riwayat perubahan" in words: what each line of the log says, the same on the phone, the PC and
// the web. The server sends what happened; this turns it into a title, the facts that matter, and
// each field a staff change set, before and after.
import {
  formatDay,
  formatDayTime,
  formatDuration,
  formatMoney,
  formatNumber,
  hasKey,
  t,
  translateOpType,
  translateRejection,
  translateRoleKey,
  type TranslationKey,
} from '@bolusi/i18n';
import type { AuditEntry, AuditKind, AuditValue } from '@bolusi/schemas';

/** The parts of the app a line can belong to, in the order the filter offers them. */
export const AUDIT_AREAS = [
  'repair',
  'sales',
  'money',
  'inventory',
  'purchasing',
  'pay',
  'approvals',
  'auth',
  'notes',
  'platform',
] as const;

/** What "Tampilkan" offers: changes (taken in, and to staff and settings), refusals, sign-ins. */
export const AUDIT_SHOWS = ['changes', 'refused', 'access'] as const;
export type AuditShow = (typeof AUDIT_SHOWS)[number];

const SHOW_KINDS: Readonly<Record<AuditShow, readonly AuditKind[]>> = {
  changes: ['work', 'admin'],
  refused: ['refused'],
  access: ['access'],
};

/** The kinds the server reads for what "Tampilkan" holds; none picked means its default. */
export function kindsOf(shows: readonly AuditShow[]): readonly AuditKind[] | undefined {
  return shows.length === 0 ? undefined : shows.flatMap((show) => SHOW_KINDS[show]);
}

export function areaLabel(area: string): string {
  const key = `auth.audit.area.${area}`;
  return hasKey(key) ? t(key as TranslationKey) : t('auth.audit.area.platform');
}

const camel = (words: string): string =>
  words.replace(/[._]([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** What was done: the op's own label, or the staff change's. */
export function auditTitle(
  entry: Pick<AuditEntry, 'kind' | 'type'> & { readonly variant?: string | null },
): string {
  if (entry.variant != null) {
    const key = `auth.audit.variant.${camel(entry.type)}.${entry.variant}`;
    if (hasKey(key)) return t(key as TranslationKey);
  }
  if (entry.kind === 'admin' || entry.kind === 'access') {
    const key = `auth.audit.action.${camel(entry.type)}`;
    if (hasKey(key)) return t(key as TranslationKey);
    // An auth op type (auth.pin_reset) reads as its op label.
    if (entry.type.startsWith('auth.')) return translateOpType(entry.type);
    return t('auth.audit.action.unknown');
  }
  return translateOpType(entry.type);
}

/** A count, with a true minus sign where stock went down. */
function qtyText(qty: number): string {
  return qty < 0 ? `\u2212${formatNumber(-qty)}` : formatNumber(qty);
}

/** The part and how many, as a fact. */
export function partFact(part: NonNullable<AuditEntry['part']>): string {
  return t('auth.audit.detail.part', { name: part.name, qty: qtyText(part.qty) });
}

/** The record in words: a jabatan by its name, not the key a preset is kept under. */
export function subjectText(entry: Pick<AuditEntry, 'entityType' | 'subject'>): string | null {
  return entry.entityType === 'role' && entry.subject !== null
    ? translateRoleKey(entry.subject)
    : entry.subject;
}

/**
 * The facts after the title, most telling first: the record (servisan number, item, person), the
 * amount, the part and how many. The note stays for the detail, where it has room.
 */
export function auditFacts(entry: AuditEntry, recordName: string | null = null): readonly string[] {
  // On a record's own history its name would only repeat on every line.
  const subject = subjectText(entry);
  return [
    ...(subject === null || entry.subject === recordName ? [] : [subject]),
    ...(entry.amount === null ? [] : [formatMoney(entry.amount)]),
    ...(entry.part === null || entry.part.name === entry.subject ? [] : [partFact(entry.part)]),
    ...(entry.part !== null && entry.part.name === entry.subject
      ? [t('auth.audit.detail.qty', { qty: qtyText(entry.part.qty) })]
      : []),
  ];
}

/** Why the server refused it, in the words its rule gave. */
export function refusalText(entry: AuditEntry): string | null {
  return entry.refusal === null
    ? null
    : t('auth.audit.detail.refusedLine', {
        reason: translateRejection(entry.refusal.code, entry.refusal.reason),
      });
}

/** When it reached the server, where that reads differently from when it was made. */
export function receivedText(entry: AuditEntry): string | null {
  if (entry.receivedAt === null) return null;
  const received = formatDayTime(entry.receivedAt);
  return received === formatDayTime(entry.at) ? null : received;
}

export interface AuditFlag {
  readonly key: 'refused' | 'late' | 'clockOff' | 'assistant';
  readonly label: string;
  readonly tone: 'danger' | 'warning' | 'neutral';
}

/** What marks a line apart: refused, reached the server late, a clock that was off, Tanya AI. */
export function auditFlags(entry: AuditEntry): readonly AuditFlag[] {
  const flag = (key: AuditFlag['key'], tone: AuditFlag['tone']): AuditFlag => ({
    key,
    label: t(`auth.audit.chip.${key}` as TranslationKey),
    tone,
  });
  return [
    ...(entry.kind === 'refused' ? [flag('refused', 'danger')] : []),
    ...(entry.late ? [flag('late', 'warning')] : []),
    ...(entry.clockOff ? [flag('clockOff', 'warning')] : []),
    ...(entry.byAssistant ? [flag('assistant', 'neutral')] : []),
  ];
}

/** Fields that hold rupiah, and one that holds seconds. */
const MONEY_FIELDS = new Set([
  'perRecord',
  'perDay',
  'priceDrop',
  'refund',
  'credit',
  'stockLoss',
  'advance',
  'monthlyRp',
  'cancelFeeCharged',
  'cancelFee',
  'cancelFeeBeforeWork',
  'cancelFeeAfterWork',
  'repairPrice',
  'quoteLine',
  'cashCount',
  'sellPrice',
  'bonLimit',
  'costLimit',
  'salary',
  'kasbonCut',
  'taxOpeningGross',
  'taxOpeningHeld',
  'safe',
]);
const TIME_FIELDS = new Set(['readyBy']);
const SECONDS_FIELDS = new Set(['idleLockSeconds']);
const PERCENT_FIELDS = new Set(['commissionPercent', 'underUmum']);
/** What an empty value means where it is not simply none: the value it falls back to. */
const NONE_WORDS: Readonly<Record<string, TranslationKey>> = {
  minimum: 'auth.audit.value.suggested',
  readyBy: 'auth.audit.value.notSure',
  commissionPercent: 'auth.audit.value.storeRate',
  sellPrice: 'auth.audit.value.umumPrice',
  underUmum: 'auth.audit.value.umumPrice',
  bonLimit: 'auth.audit.value.categoryLimit',
};

function valueText(field: string, value: AuditValue): string {
  if (value === null || value === '') return t(NONE_WORDS[field] ?? 'auth.audit.value.none');
  if (typeof value === 'boolean') return t(value ? 'auth.audit.value.yes' : 'auth.audit.value.no');
  if (typeof value === 'number') {
    if (MONEY_FIELDS.has(field)) return formatMoney(value);
    if (TIME_FIELDS.has(field)) return formatDayTime(value);
    if (PERCENT_FIELDS.has(field))
      return t('auth.audit.value.percent', { percent: formatNumber(value) });
    if (SECONDS_FIELDS.has(field)) {
      return t('auth.audit.value.minutes', { count: Math.round(value / 60) });
    }
    return formatNumber(value);
  }
  // A rate with a decimal is written as text ("7.5").
  if (PERCENT_FIELDS.has(field))
    return t('auth.audit.value.percent', { percent: formatNumber(Number(value)) });
  // Preset roles are kept by key; the reader knows them by name.
  if (field === 'roleIds') return value.split(', ').map(translateRoleKey).join(', ');
  const key = `auth.audit.value.${value}`;
  return hasKey(key) ? t(key as TranslationKey) : value;
}

/** Counts compare what was on record with what was there; their difference is the point. */
const COUNT_FIELDS = new Set(['stockCount', 'cashCount']);

export interface AuditChangeLine {
  /** Unique among one entry's lines (a price list names each category). */
  readonly key: string;
  readonly field: string;
  readonly label: string;
  /** "Sebelum", or "Tercatat" for a count. */
  readonly beforeWord: string;
  readonly before: string;
  /** "Sesudah", or "Dihitung" for a count. */
  readonly afterWord: string;
  readonly after: string;
  /** For a count, how far off the record was ("−3", "Rp\u00a020.000" short or over); else null. */
  readonly difference: string | null;
}

function differenceText(field: string, before: AuditValue, after: AuditValue): string | null {
  if (!COUNT_FIELDS.has(field) || typeof before !== 'number' || typeof after !== 'number') {
    return null;
  }
  const off = after - before;
  const size = MONEY_FIELDS.has(field) ? formatMoney(Math.abs(off)) : formatNumber(Math.abs(off));
  return off < 0 ? `\u2212${size}` : off > 0 ? `+${size}` : size;
}

/**
 * Each value a change set, named, with what it held before; one of several (a price category) reads
 * with its name. Unnamed fields stay out.
 */
export function auditChanges(entry: AuditEntry): readonly AuditChangeLine[] {
  return entry.changes.flatMap((change) => {
    const key = `auth.audit.field.${change.field}`;
    if (!hasKey(key)) return [];
    const count = COUNT_FIELDS.has(change.field);
    return [
      {
        key: `${change.field}:${change.of ?? ''}`,
        field: change.field,
        label:
          change.of === null
            ? t(key as TranslationKey)
            : `${t(key as TranslationKey)} · ${change.of}`,
        beforeWord: t(count ? 'auth.audit.detail.recorded' : 'auth.audit.detail.before'),
        before: valueText(change.field, change.before),
        afterWord: t(count ? 'auth.audit.detail.counted' : 'auth.audit.detail.after'),
        after: valueText(change.field, change.after),
        difference: differenceText(change.field, change.before, change.after),
      },
    ];
  });
}

/** How long after it was made it reached the server, when that was long. */
export function lateText(entry: AuditEntry): string | null {
  return entry.late && entry.receivedAt !== null
    ? t('auth.audit.detail.late', { duration: formatDuration(entry.receivedAt - entry.at) })
    : null;
}

/** Where to see the spot it was made on a map. */
export function mapLink(location: NonNullable<AuditEntry['location']>): string {
  return `https://www.google.com/maps/search/?api=1&query=${String(location.lat)},${String(location.lng)}`;
}

/** The day heading a line sits under: "Hari ini", "Kemarin", then the date. */
export function dayKey(at: number): string {
  return formatDay(at);
}

/**
 * Where it was made: the device; or, done straight on the server, the person's account (a sign-in in
 * a browser, a change to staff), or Bolusi itself when nobody did it.
 */
export function madeOn(entry: AuditEntry): string {
  if (entry.deviceId !== null) return entry.deviceName ?? '–';
  return t(entry.userId === null ? 'auth.audit.detail.automatic' : 'auth.audit.detail.server');
}
