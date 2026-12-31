// What a Tanya AI answer looks like on the page (docs/ai.md, "Answering a question"): its words in
// paragraphs and points, and where it says so (`[[S2]]`) the figure, records or report they came
// from. Phone and PC draw these blocks, so an answer reads the same on both. NODE-SAFE.
import { statusLabel } from '@bolusi/modules/repair';
import {
  formatDayTime,
  formatMoney,
  formatNumber,
  joinFactsWhole,
  keepNumbersWhole,
  t,
} from '@bolusi/i18n';
import {
  storeDayOf,
  storeDaysSince,
  type AppScreen,
  type AskBill,
  type AskCashMove,
  type AskEntry,
  type AskEntryKind,
  type AskItem,
  type AskMessage,
  type AskOwing,
  type AskRepair,
  type AskRepairPrice,
  type AskSale,
  type AskSource,
  type AskWhatsApp,
  type ChatCardRef,
  type ReportColumnId,
} from '@bolusi/schemas';

import { aiDayName } from '../ai-limits/model.js';
import { taskDue } from '../chat/tasks.js';
import { reportModel, type ReportTableModel } from '../reports/model.js';

import { assistantFigure, type AnsweredFigure } from './figure.js';
import { chartSpec } from './spec.js';

/** A run of an answer's words, said plainly or stressed. */
export interface AnswerSpan {
  readonly text: string;
  readonly bold: boolean;
}

/** The record a row is about; it opens where this device holds it (`useHeldRecords`). */
export interface AnswerRecord extends ChatCardRef {
  /** When it happened, for places that open by day (Riwayat penjualan). */
  readonly at: number;
}

/** The message a row is; it opens in Chat, at its place in the conversation. */
export interface AnswerMessage {
  readonly conversationId: string;
  readonly messageId: string;
}

/** What stands out about a row: its status, what is still owed. */
export interface AnswerNote {
  readonly text: string;
  readonly tone: 'plain' | 'success' | 'warning' | 'danger';
  /** A price that went up or down: an arrow says so too. */
  readonly trend?: 'up' | 'down' | undefined;
}

/** One figure of a report's row: "Pembayaran masuk", "Rp 12.480.000", "↑ naik 14%". */
export interface AnswerFigure {
  readonly label: string;
  readonly value: string;
  /** How it moved since the period before; null when not compared or unchanged. */
  readonly change: string | null;
  /** The change is a fall in something that should grow. */
  readonly bad: boolean;
}

/** One record, or one line of a report. */
export interface AnswerRow {
  readonly key: string;
  readonly title: string;
  /** Beside the title: the amount or the count it is read by; null when there is none. */
  readonly value: string | null;
  /** Under the title, quieter, one line of facts each. */
  readonly details: readonly string[];
  /** What someone wrote, in their words; absent when the row is no message. */
  readonly words?: string | undefined;
  /** Under their words, quieter: what AI saw in their photo. */
  readonly seen?: string | undefined;
  readonly notes: readonly AnswerNote[];
  /** A report's figures for this row, each under its own name; empty for a record. */
  readonly figures: readonly AnswerFigure[];
  readonly record: AnswerRecord | null;
  readonly message?: AnswerMessage;
}

/** Rows under one heading: a report has one for each of its tables, records just one. */
export interface AnswerSection {
  readonly key: string;
  /** Null when the list's own title says it. */
  readonly title: string | null;
  readonly rows: readonly AnswerRow[];
  /** The table's total, said last; null when there is none. */
  readonly total: AnswerRow | null;
}

export interface AnswerList {
  /** "Servisan", "Laporan Penjualan". */
  readonly title: string;
  /** How many there are, beside the title; null for a report. */
  readonly count: string | null;
  /** The days and the store it covers, when every row shares them; '' when there is nothing to say. */
  readonly meta: string;
  readonly sections: readonly AnswerSection[];
  /** "20 dari 57 ditampilkan": more were found than are listed; else null. */
  readonly cut: string | null;
  /** Its rows are read against each other: none waits behind a button. */
  readonly whole?: boolean;
}

/** One thing the answer was worded from, as a card. */
export type AnswerSource =
  | { readonly kind: 'figure'; readonly ref: string; readonly figure: AnsweredFigure }
  | { readonly kind: 'list'; readonly ref: string; readonly list: AnswerList }
  /** A screen of the app the answer is about: a button that opens it. */
  | { readonly kind: 'screen'; readonly ref: string; readonly screen: AppScreen };

/** Data an answer was worded from, for the person to check it against. */
export type AnswerData = Exclude<AnswerSource, { readonly kind: 'screen' }>;

export type AnswerBlock =
  | { readonly kind: 'text'; readonly key: string; readonly spans: readonly AnswerSpan[] }
  | {
      readonly kind: 'points';
      readonly key: string;
      /** The number of the first, where these are steps to take in order; null for plain points. */
      readonly start: number | null;
      readonly points: readonly (readonly AnswerSpan[])[];
    }
  | { readonly kind: 'source'; readonly key: string; readonly source: AnswerSource };

// ── the words ───────────────────────────────────────────────────────────────────────────────────

/** A count and what it counts stay on one line: "2 buah". */
const COUNTED = /(\d) (?=(?:buah|kali|hari|menit)\b)/g;
const countsWhole = (text: string): string => keepNumbersWhole(text).replace(COUNTED, '$1\u00A0');

const POINT = /^\s*[-•*]\s+/;
const STEP = /^\s*(\d{1,2})[.)]\s+/;

/** `**Rp 1.250.000**` apart from the words around it; a mark left open stresses to the line's end. */
function spansOf(line: string): AnswerSpan[] {
  return line
    .split('**')
    .map((text, index) => ({ text: text.replace(/(?<!\*)\*$/, ''), bold: index % 2 === 1 }))
    .filter((span) => span.text !== '');
}

/**
 * An answer, finished or still being written, as blocks to draw. A source stands after the lines
 * that name it, once; one that is not in `sources` (still being written, or unknown) is left out.
 */
export function answerBlocks(
  answer: string,
  sources: readonly AnswerSource[],
  writing = false,
): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  const placed = new Set<string>();
  const key = () => String(blocks.length);
  let paragraph: string[] = [];
  let points: AnswerSpan[][] = [];
  let start: number | null = null;
  const close = () => {
    if (paragraph.length > 0) {
      blocks.push({ kind: 'text', key: key(), spans: spansOf(paragraph.join('\n')) });
    }
    if (points.length > 0) blocks.push({ kind: 'points', key: key(), start, points });
    paragraph = [];
    points = [];
  };
  const text = answer
    // A mark, a point or a stress still being written at the end is not words yet.
    .replace(/\[\[?S?\d*\]?$/, '')
    .replace(writing ? /(^|\n)\s*(?:[-•]|\d{1,2}[.)]?)\s*$/ : /(^|\n)\s*[-•]\s*$/, '')
    .replace(/\*\*$/, (mark, at: number, all: string) =>
      (all.slice(0, at).split('**').length - 1) % 2 === 1 ? mark : '',
    )
    // An amount never breaks after "Rp", however the model spaced it.
    .replace(/\bRp\s+(?=\d)/g, 'Rp\u00A0')
    .replace(COUNTED, '$1\u00A0')
    // A document's number, S1A-0098.
    .replace(/(?<=\b[A-Z][A-Z0-9]*)-(?=\d)/g, '\u2011');
  for (const raw of text.split('\n')) {
    const refs = [...raw.matchAll(/\[\[(S\d+)\]\]/g)].map((match) => match[1]!);
    const line = raw
      .replace(/\s*\[\[S\d+\]\]/g, '')
      .replace(/^#+\s+/, '')
      .trim();
    if (line === '') {
      // Steps written apart are still one list.
      if (refs.length === 0 && (points.length === 0 || start === null)) close();
    } else if (POINT.test(line) || STEP.test(line)) {
      const step = STEP.exec(line);
      const next = step === null ? null : Number(step[1]);
      const goesOn = next === (start === null ? null : start + points.length);
      if (paragraph.length > 0 || !goesOn) close();
      if (points.length === 0) start = next;
      points.push(spansOf(line.replace(step === null ? POINT : STEP, '')));
    } else {
      if (points.length > 0) close();
      paragraph.push(line);
    }
    for (const ref of refs) {
      const source = sources.find((one) => one.ref === ref);
      if (source === undefined || placed.has(ref)) continue;
      close();
      placed.add(ref);
      blocks.push({ kind: 'source', key: `source:${ref}`, source });
    }
  }
  close();
  return blocks;
}

/** The answer's words in one line of text, for a screen reader or a preview. */
export function blockText(spans: readonly AnswerSpan[]): string {
  return spans.map((span) => span.text).join('');
}

// ── the sources ─────────────────────────────────────────────────────────────────────────────────

/** "28 Nov", or with its year when it is not this one's. */
function dayOf(at: number, today: string): string {
  const day = storeDayOf(at);
  const [date, month, year] = aiDayName(day).split(/\s/);
  const short = `${date ?? ''}\u00A0${(month ?? '').slice(0, 3)}`;
  return day.slice(0, 4) === today.slice(0, 4) ? short : `${short}\u00A0${year ?? ''}`;
}

/** Facts on one line, each kept whole unless it is too long for a phone (a repair, a typed reason). */
const facts = (...all: readonly (string | null)[]): string =>
  joinFactsWhole(
    all.filter((one): one is string => one !== null),
    24,
  );

/** Shown on a row only where rows of different stores are listed together. */
type StoreOf = (name: string) => string | null;

/** What is still owed; nothing paid yet needs no amount, as the row's own is right beside it. */
const owedNote = (owed: number | null, total: number | null): AnswerNote[] =>
  owed === null || owed <= 0
    ? []
    : [
        {
          text:
            owed === total
              ? t('auth.assistant.list.unpaid')
              : t('auth.assistant.list.owed', { amount: formatMoney(owed) }),
          tone: 'warning',
        },
      ];

function repairRow(row: AskRepair, storeOf: StoreOf, today: string): AnswerRow {
  return {
    key: row.id,
    title: row.customerName,
    value: row.total === null ? null : formatMoney(row.total),
    details: [
      facts(row.device, row.work),
      facts(
        row.ticketNumber,
        row.returnedAt === null
          ? t('auth.assistant.list.received', { day: dayOf(row.receivedAt, today) })
          : t('auth.assistant.list.returned', { day: dayOf(row.returnedAt, today) }),
        row.technicianName,
        storeOf(row.storeName),
      ),
      row.outside === undefined
        ? ''
        : facts(
            t('auth.assistant.list.outside', { name: keepNumbersWhole(row.outside.with) }),
            t('auth.assistant.list.since', { day: dayOf(row.outside.since, today) }),
          ),
    ].filter((line) => line !== ''),
    notes: [
      { text: statusLabel(row.status), tone: 'plain' },
      ...(row.late
        ? [
            {
              text: t('auth.assistant.list.late', {
                days: formatNumber(storeDaysSince(row.receivedAt, today)),
              }),
              tone: 'danger' as const,
            },
          ]
        : []),
      ...owedNote(row.owed, row.total),
    ],
    figures: [],
    record: { kind: 'repair.ticket', id: row.id, at: row.receivedAt },
  };
}

function saleRow(row: AskSale, storeOf: StoreOf, today: string): AnswerRow {
  return {
    key: row.id,
    title: row.goods,
    value: formatMoney(row.total),
    details: [
      facts(row.saleNumber, row.customerName, dayOf(row.soldAt, today), storeOf(row.storeName)),
    ],
    notes: owedNote(row.owed, row.total),
    figures: [],
    record: { kind: 'sales.sale', id: row.id, at: row.soldAt },
  };
}

function owingRow(row: AskOwing, storeOf: StoreOf, today: string): AnswerRow {
  const first = row.records[0];
  return {
    key: row.id,
    title: row.customerName ?? t('auth.assistant.list.noCustomer'),
    value: formatMoney(row.owed),
    details: row.records.map((one) =>
      facts(
        one.number === ''
          ? t('auth.assistant.list.bon')
          : t(`auth.assistant.list.${one.kind}`, { number: one.number }),
        t('auth.assistant.list.since', { day: dayOf(one.since, today) }),
        row.records.length > 1 ? formatMoney(one.owed) : null,
        storeOf(one.storeName),
      ),
    ),
    notes: [],
    figures: [],
    record:
      first === undefined
        ? null
        : row.customerName !== null
          ? { kind: 'repair.customer', id: row.id, at: first.since }
          : first.kind === 'bon' || first.kind === 'deposit'
            ? null
            : {
                kind: first.kind === 'repair' ? 'repair.ticket' : 'sales.sale',
                id: first.id,
                at: first.since,
              },
  };
}

function itemRow(row: AskItem): AnswerRow {
  const onHand = row.stock.reduce((sum, one) => sum + one.onHand, 0);
  return {
    key: row.id,
    title: row.name,
    value: row.stock.length === 0 ? null : formatNumber(onHand),
    details: [
      row.stock.length < 2
        ? facts(...row.stock.map((one) => one.storeName))
        : facts(...row.stock.map((one) => `${one.storeName} ${formatNumber(one.onHand)}`)),
      facts(...row.prices.map((one) => `${one.category} ${formatMoney(one.price)}`)),
    ].filter((line) => line !== ''),
    notes:
      row.stock.length > 0 && onHand <= 0
        ? [{ text: t('auth.assistant.list.out'), tone: 'danger' }]
        : [],
    figures: [],
    record: { kind: 'inventory.item', id: row.id, at: 0 },
  };
}

function billRow(row: AskBill, storeOf: StoreOf, today: string): AnswerRow {
  const due = row.dueOn === null ? null : dayOf(row.dueOn, today);
  return {
    key: row.id,
    title: row.supplierName,
    value: formatMoney(row.owed),
    details: [facts(row.billNumber, dayOf(row.billedOn, today), storeOf(row.storeName))],
    notes:
      due === null
        ? []
        : row.overdue
          ? [{ text: t('auth.assistant.list.overdue', { day: due }), tone: 'danger' }]
          : [{ text: t('auth.assistant.list.due', { day: due }), tone: 'plain' }],
    figures: [],
    record: { kind: 'purchasing.bill', id: row.id, at: row.billedOn },
  };
}

function cashMoveRow(row: AskCashMove, storeOf: StoreOf, today: string): AnswerRow {
  const reason = row.reason.trim();
  return {
    key: row.id,
    title: reason === '' ? row.category : reason,
    value: `${row.direction === 'in' ? '+' : '\u2212'}${formatMoney(row.amount)}`,
    details: [
      facts(reason === '' ? null : row.category, dayOf(row.at, today), storeOf(row.storeName)),
    ],
    notes: [],
    figures: [],
    record: null,
  };
}

function repairPriceRow(row: AskRepairPrice): AnswerRow {
  return {
    key: row.id,
    title: row.work,
    value: formatMoney(row.price),
    details: [
      row.phones,
      facts(...row.stores.map((one) => `${one.storeName} ${formatMoney(one.price)}`)),
    ].filter((line) => line !== ''),
    notes: [],
    figures: [],
    record: null,
  };
}

/** A number of an entry as it is read: "Rp 250.000", "3 buah", "3", or "+3" for a change in stock. */
function entryNumber({ value, unit }: Pick<AskEntry['figures'][number], 'value' | 'unit'>): string {
  if (unit === 'rp') return formatMoney(value);
  const count = formatNumber(Math.abs(value));
  if (unit === 'pieces') return t('auth.assistant.list.pieces', { count });
  if (value < 0) return `\u2212${count}`;
  return unit === 'change' && value > 0 ? `+${count}` : count;
}

/** The day of an entry, where its own words do not say it. */
function entryWhen(row: AskEntry, kind: AskEntryKind, today: string, now: number): string | null {
  if (row.at === null) return null;
  if (kind === 'stockMoves') return dayOf(row.at, today);
  if (kind === 'changes') return formatDayTime(row.at, now).replaceAll(' ', '\u00A0');
  if (kind === 'customers') {
    return t('auth.assistant.list.lastHere', { day: dayOf(row.at, today) });
  }
  return null;
}

/** A record the server words itself: pay, attendance, a Kiriman, a request. */
function entryRow(
  row: AskEntry,
  kind: AskEntryKind,
  storeOf: StoreOf,
  today: string,
  now: number,
): AnswerRow {
  const when = entryWhen(row, kind, today, now);
  // A Kiriman names both its stores.
  const store = kind === 'transfers' ? null : storeOf(row.storeName);
  return {
    key: row.id,
    title: keepNumbersWhole(row.title),
    value: row.value === null ? null : entryNumber(row.value),
    details: [
      facts(row.customerName === row.title ? null : row.customerName, ...row.facts, when, store),
      ...(kind === 'changes' ? [] : row.lines.map(countsWhole)),
    ].filter((line) => line !== ''),
    // What it was and what it became is what a change is read for.
    ...(kind === 'changes' && row.lines.length > 0
      ? { words: row.lines.map(countsWhole).join('\n') }
      : {}),
    notes:
      row.status === null
        ? []
        : [
            {
              text: keepNumbersWhole(row.status.text),
              tone: row.status.alert ? 'warning' : row.status.good === true ? 'success' : 'plain',
              trend: row.status.trend,
            },
          ],
    figures: row.figures.map((one) => ({
      label: one.label,
      value: entryNumber(one),
      change: null,
      bad: false,
    })),
    record: row.record === null ? null : { ...row.record, at: row.at ?? 0 },
  };
}

/** What someone typed, their amounts kept on one line: "Rp 450.000". */
const writtenWhole = (text: string): string =>
  countsWhole(text).replace(/\b(Rp\.?) (?=\d)/gi, '$1\u00A0');

/** What a message carries besides its words: "Foto", "S1A-0100". */
const carried = (row: AskMessage): string =>
  facts(
    ...row.carries
      .filter((kind) => kind !== 'card' && !(kind === 'image' && row.photo !== null))
      .map((kind) => t(`auth.chat.find.${kind}`)),
    row.card,
  );

/** Where a message stands, when its list does not say it: "chat Belanja", or a one-to-one's reader. */
function chatOf(row: AskMessage, storeOf: StoreOf): string | null {
  const chat = storeOf(row.chat);
  if (chat === null) return null;
  // Someone's own chat with the person asking is called by their name.
  return !row.mine && row.chat === row.sender
    ? t('auth.assistant.list.toYou')
    : t('auth.assistant.list.inChat', { name: chat });
}

/** A message of Chat: who wrote it, where and when, and their words. */
function messageRow(row: AskMessage, storeOf: StoreOf, now: number): AnswerRow {
  const what = carried(row);
  return {
    key: row.id,
    title: row.mine ? t('auth.chat.you') : row.sender,
    value: null,
    details: [
      facts(
        formatDayTime(row.at, now).replaceAll(' ', '\u00A0'),
        chatOf(row, storeOf),
        what === '' ? null : what,
      ),
    ],
    ...(row.text === '' ? {} : { words: writtenWhole(row.text) }),
    ...(row.photo === null
      ? {}
      : { seen: t('auth.assistant.list.photo', { text: keepNumbersWhole(row.photo) }) }),
    notes: [],
    figures: [],
    record: null,
    message: { conversationId: row.conversationId, messageId: row.id },
  };
}

/** Whose WhatsApp it was written on. */
const whatsAppOf = (row: AskWhatsApp): string =>
  row.storeName ?? t('auth.assistant.list.ownWhatsApp');

const customerOf = (row: AskWhatsApp): string =>
  keepNumbersWhole(row.customerName ?? t('auth.assistant.list.hiddenNumber'));

/** The one customer a list is the chat with; null when it is of several, or of who waits. */
function oneCustomer(source: Extract<Records, { kind: 'whatsApp' }>): string | null {
  const [first, second] = new Set(source.rows.map(customerOf));
  return source.unanswered === true || first === undefined || second !== undefined ? null : first;
}

/**
 * A WhatsApp message with a customer: theirs under their name, ours under the store's own word, and
 * whom it went to where the list is not of one chat.
 */
function whatsAppRow(
  row: AskWhatsApp,
  storeOf: StoreOf,
  now: number,
  chat: string | null,
): AnswerRow {
  const name = customerOf(row);
  const us = t(`auth.assistant.list.from.${row.storeName === null ? 'you' : 'store'}`);
  const carries = row.carries === null ? null : t(`auth.assistant.list.whatsApp.${row.carries}`);
  // With no words of its own, what it is is what there is to read.
  const words = row.text === '' ? carries : writtenWhole(row.text);
  return {
    key: row.id,
    title: row.fromCustomer
      ? name
      : chat !== null
        ? us
        : t('auth.assistant.list.toCustomer', { from: us, name }),
    value: null,
    details: [
      facts(
        formatDayTime(row.at, now).replaceAll(' ', '\u00A0'),
        storeOf(whatsAppOf(row)),
        row.text === '' ? null : carries,
      ),
    ],
    ...(words === null ? {} : { words }),
    notes: [],
    figures: [],
    record: null,
  };
}

/** What a task's day asks for: red once late, amber on the day itself. */
function dueNote(task: NonNullable<AskMessage['task']>, now: number): AnswerNote[] {
  if (task.done) return [{ text: t('auth.assistant.list.done'), tone: 'success' }];
  if (task.dueOn === null) return [];
  const day = taskDue(task.dueOn, now).text;
  if (task.overdue) return [{ text: t('auth.chat.task.overdue', { day }), tone: 'danger' }];
  return task.dueOn === storeDayOf(now)
    ? [{ text: t('auth.chat.task.due', { day }), tone: 'warning' }]
    : [];
}

/** A task given in Chat: what it is, for whom, who gave it, and by when. */
function taskRow(row: AskMessage, storeOf: StoreOf, now: number): AnswerRow {
  const { task } = row;
  const notes = task === null ? [] : dueNote(task, now);
  return {
    ...messageRow(row, storeOf, now),
    title: row.text === '' ? t('auth.chat.task.wordless') : writtenWhole(row.text),
    words: undefined,
    details: [
      ...(task === null
        ? []
        : [
            facts(
              task.yours
                ? t('auth.chat.task.mine')
                : t('auth.chat.task.to', { name: task.assignee }),
              notes.length > 0 || task.dueOn === null
                ? null
                : t('auth.chat.task.due', { day: taskDue(task.dueOn, now).text }),
            ),
          ]),
      facts(
        t('auth.chat.task.from', { name: row.mine ? t('auth.chat.you') : row.sender }),
        !row.mine && row.chat === row.sender ? null : chatOf(row, storeOf),
      ),
    ],
    notes,
  };
}

/** Columns where a fall is bad news, so it stands out. */
const FALL_IS_BAD: ReadonlySet<ReportColumnId> = new Set([
  'payments',
  'income',
  'profit',
  'margin',
  'returned',
  'sold',
  'amount',
  'omzet',
]);

function reportRow(table: ReportTableModel, row: ReportTableModel['rows'][number]): AnswerRow {
  return {
    key: row.key,
    title: row.label,
    value: null,
    details: [],
    notes: [],
    figures: row.cells.flatMap((cell, index) => {
      const column = table.columns[index];
      return column === undefined || cell.value === null || cell.text === ''
        ? []
        : [
            {
              label: column.header,
              value: cell.text,
              change: cell.change,
              bad: cell.fell && FALL_IS_BAD.has(column.id),
            },
          ];
    }),
    record: null,
  };
}

function reportList(source: Extract<AskSource, { kind: 'report' }>, today: string): AnswerList {
  // An answer lists the figures; nothing in it opens.
  const model = reportModel({ ...source, today, opens: false });
  const store = source.stores.find((one) => one.id === source.storeId);
  return {
    title: t('auth.assistant.list.report', { report: t(`auth.reports.tab.${source.report}`) }),
    count: null,
    meta: facts(model.range, store?.name ?? null),
    sections: model.tables
      .filter((table) => table.rows.length > 0)
      .map((table) => ({
        key: table.id,
        title: table.title,
        rows: table.rows.map((row) => reportRow(table, row)),
        total: table.total === null ? null : reportRow(table, table.total),
      })),
    cut: null,
  };
}

type Records = Exclude<AskSource, { kind: 'figure' } | { kind: 'report' } | { kind: 'screen' }>;

/** The names of the stores the rows are of, or of the conversations. */
function storeNames(source: Records): string[] {
  const names =
    source.kind === 'owing'
      ? source.rows.flatMap((row) => row.records.map((one) => one.storeName))
      : source.kind === 'items' || source.kind === 'repairPrices'
        ? []
        : source.kind === 'messages' || source.kind === 'chatTasks'
          ? source.rows.map((row) => row.chat)
          : source.kind === 'whatsApp'
            ? source.rows.map(whatsAppOf)
            : source.rows.map((row) => row.storeName);
  return [...new Set(names)];
}

function recordTitle(source: Records): string {
  if (source.kind === 'whatsApp') {
    if (source.unanswered === true) return t('auth.assistant.list.unanswered');
    const name = oneCustomer(source);
    if (name !== null) return t('auth.assistant.list.chatWith', { name });
  }
  return t(`auth.assistant.list.title.${source.kind}`);
}

function recordList(source: Records, today: string, now: number): AnswerList {
  const stores = storeNames(source);
  const storeOf: StoreOf = (name) => (stores.length > 1 ? name : null);
  const rows = ((): AnswerRow[] => {
    switch (source.kind) {
      case 'repairs':
        return source.rows.map((row) => repairRow(row, storeOf, today));
      case 'sales':
        return source.rows.map((row) => saleRow(row, storeOf, today));
      case 'owing':
        return source.rows.map((row) => owingRow(row, storeOf, today));
      case 'items':
        return source.rows.map(itemRow);
      case 'bills':
        return source.rows.map((row) => billRow(row, storeOf, today));
      case 'cashMoves':
        return source.rows.map((row) => cashMoveRow(row, storeOf, today));
      case 'repairPrices':
        return source.rows.map(repairPriceRow);
      case 'messages':
        return source.rows.map((row) => messageRow(row, storeOf, now));
      case 'chatTasks':
        return source.rows.map((row) => taskRow(row, storeOf, now));
      case 'whatsApp':
        return source.rows.map((row) => whatsAppRow(row, storeOf, now, oneCustomer(source)));
      default:
        return source.rows.map((row) => entryRow(row, source.kind, storeOf, today, now));
    }
  })();
  return {
    title: recordTitle(source),
    count: formatNumber(source.found),
    meta: [...new Set([source.about, ...(stores.length === 1 ? stores : [])])]
      .filter((one) => one !== undefined)
      .map((one) => keepNumbersWhole(one))
      .join('\u00A0· '),
    sections: [{ key: source.kind, title: null, rows, total: null }],
    cut:
      source.found > rows.length
        ? t('auth.assistant.list.cut', {
            shown: formatNumber(rows.length),
            found: formatNumber(source.found),
          })
        : null,
  };
}

/** What opens the rest of a card: "Lihat semua (12)", "Lihat 20 dari 31" where not all are listed. */
export const listMore = (list: AnswerList, all: string): string =>
  list.cut === null || list.count === null
    ? t('auth.assistant.list.all', { count: all })
    : t('auth.assistant.list.some', { shown: all, found: list.count });

/** How many rows a card shows before "Lihat semua". */
export const ANSWER_ROWS_SHOWN = 4;

export interface ShownList {
  readonly sections: readonly AnswerSection[];
  /** How many rows wait behind "Lihat semua (n)", counted with those shown; null when none do. */
  readonly all: string | null;
}

/** The rows a card draws, closed (the first few of its first section) or opened (every one). */
export function shownList(list: AnswerList, open: boolean): ShownList {
  const total = list.sections.reduce((sum, section) => sum + section.rows.length, 0);
  // One more row takes no more room than the button that would hide it.
  const fits = list.whole === true || (total <= ANSWER_ROWS_SHOWN + 1 && list.sections.length <= 1);
  if (fits) return { sections: list.sections, all: null };
  const [first] = list.sections;
  const all = formatNumber(total);
  if (open || first === undefined) return { sections: list.sections, all };
  const rows = first.rows.slice(0, ANSWER_ROWS_SHOWN);
  // A total under a few of its rows would read as theirs.
  const whole = rows.length === first.rows.length;
  return { sections: [{ ...first, rows, total: whole ? first.total : null }], all };
}

/** Everything an answer was worded from, as cards; what holds no row is left out. */
export function answerSources(
  sources: readonly AskSource[],
  today: string,
  now: number = Date.now(),
): AnswerSource[] {
  return sources.flatMap((source, index): AnswerSource[] => {
    if (source.kind === 'figure') {
      const figure = {
        ...assistantFigure(source.figure, index),
        spec: chartSpec(source.figure, today),
      };
      return [{ kind: 'figure', ref: source.ref, figure }];
    }
    if (source.kind === 'screen') {
      return [{ kind: 'screen', ref: source.ref, screen: source.screen }];
    }
    const list =
      source.kind === 'report' ? reportList(source, today) : recordList(source, today, now);
    return list.sections.every((section) => section.rows.length === 0)
      ? []
      : [{ kind: 'list', ref: source.ref, list }];
  });
}

/** What the button over the sources an answer does not name says: the one there is by name. */
export function otherSourcesLabel(sources: readonly AnswerData[]): string {
  const [first] = sources;
  if (first === undefined || sources.length > 1) {
    return t('auth.assistant.otherSources', { count: sources.length });
  }
  return first.kind === 'figure' ? first.figure.title : listTitle(first.list);
}

/** "Belum lunas (2)", "Laporan Toko". */
export const listTitle = (list: AnswerList): string =>
  list.count === null ? list.title : `${list.title} (${list.count})`;
