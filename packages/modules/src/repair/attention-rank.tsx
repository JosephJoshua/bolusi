/**
 * Perlu dicek as one list: what waits on this person first, then money and stock that may be lost,
 * then the rest. In the first and last band the oldest leads; among possible losses the most rupiah
 * leads. Every kind of row and every list counted here has its band, so a new one cannot be left out.
 */
import { formatMoney } from '@bolusi/i18n';

import {
  ATTENTION_COUNTS,
  ATTENTION_COUNT_KEY,
  ATTENTION_COUNTED_KEY,
  ATTENTION_SECTION_COPY,
  attentionCount,
  type Attention,
  type AttentionCount,
  type AttentionGroup,
  type AttentionItem,
  type AttentionLine,
  type AttentionSection,
} from './attention.js';
import { tn, type RepairKey } from './i18n.js';

export const ATTENTION_BANDS = ['waiting', 'loss', 'other'] as const;
export type AttentionBand = (typeof ATTENTION_BANDS)[number];

export const ATTENTION_BAND_TITLE: Readonly<Record<AttentionBand, RepairKey>> = {
  waiting: 'repair.attention.band.waiting',
  loss: 'repair.attention.band.loss',
  other: 'repair.attention.band.other',
};

export const SECTION_BAND: Readonly<Record<AttentionSection, AttentionBand>> = {
  requests: 'waiting',
  wrongGrades: 'loss',
  bon: 'loss',
  outsidePay: 'other',
  recurring: 'other',
  handover: 'loss',
  handoverMissing: 'loss',
  thr: 'other',
  claimSoon: 'loss',
  unanswered: 'loss',
  paidAfterCancel: 'loss',
  paidTwice: 'loss',
  refundedTwice: 'loss',
  quoteSoldTwice: 'loss',
  dayLimit: 'loss',
  cash: 'loss',
  countRedone: 'loss',
  cardAfterMatch: 'loss',
  voidedAfterMatch: 'loss',
  recurringTwice: 'loss',
  cashOutBackdated: 'loss',
  accountClosed: 'loss',
  refundedUnheard: 'loss',
  refundedForRefused: 'loss',
  takenOffTwice: 'loss',
  refundedTooMuch: 'loss',
  outsideJobMissing: 'loss',
  nota: 'loss',
  stock: 'loss',
  oddCount: 'loss',
  rusak: 'loss',
  price: 'loss',
  noRepairType: 'other',
  cancelFee: 'loss',
  partAfterCancel: 'loss',
  claimPart: 'loss',
  oftenFaulty: 'loss',
  margins: 'loss',
  accessory: 'other',
  storeJobBack: 'loss',
  unrepairable: 'loss',
  shopDamage: 'loss',
  handoverPhoto: 'loss',
  order: 'other',
  incomplete: 'other',
  billPrice: 'loss',
  oddCost: 'loss',
  clock: 'other',
  kasbonOverpaid: 'loss',
  commissionOverpaid: 'loss',
  payOffline: 'loss',
  transferLost: 'loss',
  arrivalVoided: 'other',
  rusakBack: 'other',
  arrivedLate: 'other',
  twoDevices: 'other',
};

const COUNT_BAND: Readonly<Record<AttentionCount, AttentionBand>> = {
  opnameWaiting: 'waiting',
  refused: 'waiting',
  missing: 'loss',
  outside: 'other',
  kasDifference: 'loss',
  kasOpening: 'other',
  belowZero: 'loss',
  transfersOver: 'loss',
  // The receiving store waits to hear who pays.
  transfersBroken: 'waiting',
  uncollected: 'other',
  ordersOverdue: 'other',
  partlyReceived: 'other',
  transfersLate: 'other',
  opnameUnapplied: 'other',
};

/** A list worked off in its own place, as a row: what waits there and how many. */
export interface AttentionListRow {
  readonly section: 'list';
  readonly id: AttentionCount;
  /** The rupiah that may be lost over it, where the list has one figure. */
  readonly stake: number | null;
  readonly line: AttentionLine;
  /** `line.value` with what is counted ("1 keranjang"). */
  readonly counted: string;
}

export type RankedRow = AttentionItem | AttentionListRow;

/** What only the server holds for this person to decide: a colleague's held records, a new browser. */
export type ServerRow = ServerRowOf<'heldWork'> | ServerRowOf<'browser'>;

interface ServerRowOf<Section extends string> {
  readonly section: Section;
  readonly id: string;
  readonly stake: null;
  readonly line: AttentionLine;
}

const SERVER_KIND = {
  heldWork: 'repair.attention.heldWork.kindName',
  browser: 'repair.attention.browserKind',
} as const satisfies Record<ServerRow['section'], RepairKey>;

const fromServer = (row: RankedRow | ServerRow): row is ServerRow =>
  row.section === 'heldWork' || row.section === 'browser';

export interface RankedBand {
  readonly band: AttentionBand;
  readonly rows: readonly RankedRow[];
}

export function bandOf(row: RankedRow | ServerRow): AttentionBand {
  if (fromServer(row)) return 'waiting';
  return row.section === 'list' ? COUNT_BAND[row.id] : SECTION_BAND[row.section];
}

/**
 * What names a row among all the others. A record can be flagged for more than one thing, and one
 * servisan can wait in several kinds, so its own id does not.
 */
export function rankedRowId(row: RankedRow | ServerRow): string {
  if ('flagged' in row) return row.flagged.conflictId;
  return row.section === 'list' ? row.id : `${row.section}.${row.id}`;
}

/** What a list is about, where a row says its kind. */
const LIST_KIND: Readonly<Record<AttentionCount, RepairKey>> = {
  missing: 'repair.attention.listKind.repair',
  outside: 'repair.attention.listKind.repair',
  uncollected: 'repair.attention.listKind.repair',
  belowZero: 'repair.attention.listKind.stock',
  ordersOverdue: 'repair.attention.listKind.orders',
  partlyReceived: 'repair.attention.listKind.orders',
  transfersOver: 'repair.attention.listKind.transfers',
  transfersBroken: 'repair.attention.listKind.transfers',
  transfersLate: 'repair.attention.listKind.transfers',
  opnameWaiting: 'repair.attention.listKind.opname',
  opnameUnapplied: 'repair.attention.listKind.opname',
  kasDifference: 'repair.attention.listKind.cash',
  kasOpening: 'repair.attention.listKind.cash',
  refused: 'repair.attention.listKind.refused',
};

/** What kind of record a row is. */
export function kindTitle(row: RankedRow | ServerRow): string {
  if (fromServer(row)) return tn(SERVER_KIND[row.section]);
  return row.section === 'list'
    ? tn(LIST_KIND[row.id])
    : tn(ATTENTION_SECTION_COPY[row.section].title);
}

/** The servisan number a row is on, for search by code; none for a flagged record. */
function rowTicketNumber(row: RankedRow | ServerRow): string {
  if (row.section === 'requests') return row.request.ticket?.ticketNumber ?? '';
  if (row.section === 'wrongGrades') return row.ticket.ticket.ticketNumber;
  if (row.section === 'outsidePay') return row.job.ticketNumber;
  return '';
}

/** An amount as the rows write it, with its sign for rupiah. */
const AMOUNT = /Rp\s*\d[\d.]*/g;

/** What a search of Perlu dicek reads of a row, the same on the phone and the PC. */
export const RANKED_SEARCH = {
  id: rankedRowId,
  document: (row: RankedRow | ServerRow) => {
    const { what, value, on, note, meta } = row.line;
    const said = [kindTitle(row), what, on ?? '', note ?? '', meta];
    return {
      // Amounts are matched whole, as numbers: split at their dots, "000" is in every one.
      text: said.map((text) => text.replace(AMOUNT, ' ')),
      numbers: [value ?? '', ...said].flatMap((text) => text.match(AMOUNT) ?? []),
      codes: [rowTicketNumber(row)],
    };
  },
  value: () => null,
};

/** The lists with something in them, as rows. */
export function attentionLists(attention: Attention, refused: number): readonly AttentionListRow[] {
  return ATTENTION_COUNTS.flatMap((key) => {
    const count = attentionCount(key, attention, refused);
    const stake = key === 'kasDifference' ? attention.kasDifferenceAmount : null;
    return count === 0
      ? []
      : [
          {
            section: 'list' as const,
            id: key,
            stake,
            counted:
              stake === null ? tn(ATTENTION_COUNTED_KEY[key], { count }) : formatMoney(stake),
            line: {
              what: tn(ATTENTION_COUNT_KEY[key]),
              // What the drawer is off by says more than how many drawers are.
              value: stake === null ? String(count) : formatMoney(stake),
              on: null,
              note: null,
              meta: '',
              tone: 'text' as const,
            },
          },
        ];
  });
}

/**
 * Rupiah known to be at stake leads a possible loss. A list with no single amount follows them,
 * ahead of the rows whose loss no one can put a figure on.
 */
function lossOrder(a: RankedRow, b: RankedRow): number {
  const rank = (row: RankedRow): number =>
    row.stake !== null ? 0 : row.section === 'list' ? 1 : 2;
  const byRank = rank(a) - rank(b);
  if (byRank !== 0) return byRank;
  return (b.stake ?? 0) - (a.stake ?? 0) || oldestFirst(a, b);
}

/** Oldest first; a list, whose age is not read, after the rows that have one. */
function oldestFirst(a: RankedRow, b: RankedRow): number {
  const since = (row: RankedRow): number =>
    row.section === 'list' ? Number.MAX_SAFE_INTEGER : row.since;
  return since(a) - since(b);
}

/** A band's rows in the order it shows them. */
function inOrder<Row extends RankedRow>(band: AttentionBand, rows: readonly Row[]): readonly Row[] {
  return [...rows].sort(band === 'loss' ? lossOrder : oldestFirst);
}

/** The kinds with their rows in the order they have among all of them. */
export function rankedKinds(groups: readonly AttentionGroup[]): readonly AttentionGroup[] {
  return groups.map(({ section, items }) => ({
    section,
    items: inOrder(SECTION_BAND[section], items),
  }));
}

/** Every row in the one order both apps show, by band; a band with nothing in it is left out. */
export function rankedAttention(
  groups: readonly AttentionGroup[],
  lists: readonly AttentionListRow[],
): readonly RankedBand[] {
  const rows: readonly RankedRow[] = [...groups.flatMap((group) => group.items), ...lists];
  return ATTENTION_BANDS.flatMap((band) => {
    const own = rows.filter((row) => bandOf(row) === band);
    return own.length === 0 ? [] : [{ band, rows: inOrder(band, own) }];
  });
}
