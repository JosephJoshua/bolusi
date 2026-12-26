// "Mulai menggunakan Bolusi" (agreed with the owner 2026-12-13): what the store already owed and was owed
// when it started with Bolusi, the same on the phone and the PC. Four lists (a supplier's unpaid
// notas, customers' bon and Titipan, employees' kasbon), each entry cancelled while nothing is paid
// on it, and an import of the lot from one sheet (opening-sheet.ts). Every entry goes through the
// modules' own owner-only commands, so the server judges it as if typed. The apps only draw this.
import { errorCodeOrUnexpected, normalizeText, refusalKeyOf } from '@bolusi/core';
import { formatDayInText, formatDayTimeInText, formatMoney, translateFailure } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS } from '@bolusi/schemas';
import { useRef, useState } from 'react';

import { MONEY_PERMISSION } from '../money/constants.js';
import type { BillRow } from '../purchasing/bills/queries.js';
import type { SupplierRow } from '../purchasing/queries.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import type { OpeningKasbonRow } from '../pay/queries.js';
import type { PayPerson } from '../pay/runtime.js';
import { payCancelAllowed } from '../pay/machine.js';
import type { OpeningAnswerRow, OpeningCustomerRow, SaleCustomerRow } from '../sales/queries.js';
import {
  useActionRunner,
  useLiveQuery,
  type ActionRunner,
  type QueryState,
} from '../screen-kit/index.js';
import { listDownload, type ListDownload } from '../screen-kit/sheet.js';
import { csvText, readCsvRows } from '../shared/csv.js';
import { readXlsxRows, XlsxReadError } from '../shared/xlsx.js';

import { tn, type RepairKey } from './i18n.js';
import {
  OPENING_KINDS,
  readOpeningSheet,
  type OpeningKind,
  type OpeningRow,
  type OpeningRowProblem,
} from './opening-sheet.js';
import { useRepairRuntime, type RepairRuntime } from './runtime.js';

export { OPENING_KINDS, type OpeningKind };

const DAY_MS = 86_400_000;

/** Only an owner enters what the store started with, as for its bank and kasbon openings. */
export function canUseOpeningKit(runtime: { hasPermission(id: string): boolean }): boolean {
  return runtime.hasPermission(MONEY_PERMISSION.recordAccountMoney);
}

export type OpeningEntryState = 'owed' | 'settled' | 'cancelled';

/** One entry on the page, as both apps draw it. */
export interface OpeningEntry {
  readonly kind: OpeningKind;
  readonly id: string;
  readonly name: string;
  /** A line of facts: the nota, the phone, when it falls due, the installment. */
  readonly facts: string;
  readonly amount: number;
  /** What is still owed, or left of the Titipan. */
  readonly left: number;
  readonly state: OpeningEntryState;
  /** Cancelled only while all of it stands: nothing paid back, spent or taken off pay. */
  readonly canCancel: boolean;
}

export interface OpeningSection {
  readonly kind: OpeningKind;
  readonly title: string;
  /** What still stands across the list: "Sisa Rp 1.250.000", or null when nothing does. */
  readonly standing: string | null;
  readonly entries: readonly OpeningEntry[];
}

const SECTION_TITLE: Readonly<Record<OpeningKind, RepairKey>> = {
  supplier: 'repair.opening.section.supplier',
  bon: 'repair.opening.section.bon',
  deposit: 'repair.opening.section.deposit',
  kasbon: 'repair.opening.section.kasbon',
};

export const OPENING_KIND_LABEL: Readonly<Record<OpeningKind, RepairKey>> = {
  supplier: 'repair.opening.kind.supplier',
  bon: 'repair.opening.kind.bon',
  deposit: 'repair.opening.kind.deposit',
  kasbon: 'repair.opening.kind.kasbon',
};

const facts = (...parts: (string | null)[]): string =>
  parts.filter((part): part is string => part !== null && part !== '').join(' · ');

interface OpeningData {
  readonly bills: readonly BillRow[];
  readonly customers: readonly OpeningCustomerRow[];
  readonly kasbons: readonly OpeningKasbonRow[];
}

async function readOpenings(rt: RepairRuntime): Promise<OpeningData> {
  const [bills, customers, kasbons] = await Promise.all([
    rt.purchasing === undefined
      ? []
      : rt.purchasing
          .query('listBills', { filter: 'all', opening: true, limit: 500 })
          .then((page) => page.rows as readonly BillRow[]),
    rt.sales === undefined ? [] : rt.sales.query('openingCustomers', {}).then((page) => page.rows),
    rt.pay === undefined ? [] : rt.pay.query('openingKasbons', {}).then((page) => page.rows),
  ]);
  return { bills, customers, kasbons };
}

/** Whether something the store owed or was owed before Bolusi is written down and stands. */
async function hasOpenings(rt: RepairRuntime): Promise<boolean> {
  const entries = entriesOf(await readOpenings(rt));
  return OPENING_KINDS.some((kind) => entries[kind].some((entry) => entry.state !== 'cancelled'));
}

/** The owner's standing "Tidak ada", or null while nobody said so. */
async function readNoOpenings(rt: RepairRuntime): Promise<OpeningAnswerRow | null> {
  if (rt.sales === undefined) return null;
  const answer = (await rt.sales.query('openingAnswer', {})).rows[0]!;
  return answer.none ? answer : null;
}

/** Whether what came before Bolusi is settled: written down, or an owner said there was none. */
export async function openingsAnswered(rt: RepairRuntime): Promise<boolean> {
  return (await readNoOpenings(rt)) !== null || (await hasOpenings(rt));
}

/** "Tidak ada" on the page of what came before Bolusi, the same on the phone and the PC. */
export interface OpeningAnswer {
  readonly runner: ActionRunner;
  /** Nothing is written down and nobody answered yet: the page asks. */
  readonly asks: boolean;
  /** "Dijawab Yosep Wanggai · 26 Des 09.00" while the answer stands and nothing is written down. */
  readonly answeredBy: string | null;
  /** Records the answer, or takes it back; the page itself then shows it. */
  readonly answer: (none: boolean) => void;
}

export function useOpeningAnswer(): OpeningAnswer {
  const repair = useRepairRuntime();
  const runner = useActionRunner();
  const read = useLiveQuery(
    repair,
    async (rt) => ({
      standing: rt.sales === undefined || (await hasOpenings(rt)),
      none: await readNoOpenings(rt),
    }),
    'openingAnswer',
  );
  const open = read.status === 'ready' && !read.data.standing ? read.data : null;
  return {
    runner,
    asks: open !== null && open.none === null,
    answeredBy:
      open === null || open.none === null || open.none.at === null
        ? null
        : tn('repair.opening.answer.by', {
            who: [
              ...(open.none.by === null ? [] : [open.none.by]),
              formatDayTimeInText(open.none.at, Date.now()),
            ].join(' · '),
          }),
    answer: (none) => {
      void runner.run(() => repair.sales!.run('answerOpening', { none }));
    },
  };
}

function entriesOf(data: OpeningData): Readonly<Record<OpeningKind, OpeningEntry[]>> {
  const due = (at: number | null) =>
    at === null ? null : tn('repair.opening.fact.due', { date: formatDayInText(at) });
  const out: Record<OpeningKind, OpeningEntry[]> = {
    supplier: [],
    bon: [],
    deposit: [],
    kasbon: [],
  };
  for (const bill of data.bills) {
    out.supplier.push({
      kind: 'supplier',
      id: bill.id,
      name: bill.supplierName,
      facts: facts(
        bill.supplierRef === null
          ? null
          : tn('repair.opening.fact.nota', { ref: bill.supplierRef }),
        due(bill.dueOn),
      ),
      amount: bill.total,
      left: bill.balance,
      state: bill.status !== 'open' ? 'cancelled' : bill.balance === 0 ? 'settled' : 'owed',
      canCancel: bill.status === 'open' && bill.paid === 0,
    });
  }
  for (const row of data.customers) {
    const cancelled = row.voidedAt !== null;
    out[row.kind].push({
      kind: row.kind,
      id: row.id,
      name: row.name,
      facts: facts(row.phone, row.kind === 'bon' ? due(row.dueOn) : null),
      amount: row.amount,
      left: row.left,
      state: cancelled ? 'cancelled' : row.left <= 0 ? 'settled' : 'owed',
      canCancel: !cancelled && row.left >= row.amount,
    });
  }
  for (const row of data.kasbons) {
    const cancelled = row.voidedAt !== null;
    out.kasbon.push({
      kind: 'kasbon',
      id: row.id,
      name: row.name ?? '',
      facts: tn('repair.opening.fact.installment', { amount: formatMoney(row.installment) }),
      amount: row.amount,
      // A person's kasbon is one balance: this entry reads what of it is still owed, at most itself.
      left: Math.max(0, Math.min(row.balance, row.amount)),
      state: cancelled ? 'cancelled' : row.balance <= 0 ? 'settled' : 'owed',
      // On the opening-balance account, never a drawer: no count can settle it.
      canCancel: payCancelAllowed('advance', { ...row, drawerSettled: false }),
    });
  }
  // What still stands first, then what was settled, then what was cancelled.
  const rank: Readonly<Record<OpeningEntryState, number>> = { owed: 0, settled: 1, cancelled: 2 };
  for (const kind of OPENING_KINDS) {
    out[kind].sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name, 'id'));
  }
  return out;
}

/** The lists that hold something, kept live: none at all before the first entry. */
export function useOpeningKit(): QueryState<readonly OpeningSection[]> {
  const repair = useRepairRuntime();
  return useLiveQuery(
    repair,
    async (rt): Promise<readonly OpeningSection[]> => {
      const entries = entriesOf(await readOpenings(rt));
      return OPENING_KINDS.filter((kind) => kindAvailable(rt, kind))
        .map((kind) => {
          const standing = entries[kind]
            .filter((entry) => entry.state === 'owed')
            .reduce((sum, entry) => sum + entry.left, 0);
          return {
            kind,
            title: tn(SECTION_TITLE[kind]),
            standing:
              standing === 0
                ? null
                : tn(kind === 'deposit' ? 'repair.opening.heldTotal' : 'repair.opening.owedTotal', {
                    amount: formatMoney(standing),
                  }),
            entries: entries[kind],
          };
        })
        .filter((section) => section.entries.length > 0);
    },
    'openingKit',
  );
}

/** What an entry's row says on its right: what is left, or that it is settled or cancelled. */
export function openingEntryFigure(entry: OpeningEntry): string {
  if (entry.state === 'cancelled') return tn('repair.opening.state.cancelled');
  if (entry.state === 'settled') return tn('repair.opening.state.settled');
  return formatMoney(entry.left);
}

export interface OpeningCancel {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly reasonError: string | null;
  readonly title: string;
  readonly save: (onDone: (notice: string) => void) => void;
}

/** Cancelling one entry entered by mistake, with why. */
export function useOpeningCancel(entry: OpeningEntry): OpeningCancel {
  const repair = useRepairRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problem = reason.trim() === '' ? tn('repair.opening.cancelReasonMissing') : null;
  const run = (why: string): Promise<unknown> => {
    switch (entry.kind) {
      case 'supplier':
        return repair.purchasing!.run('voidBill', { billId: entry.id, reason: why });
      case 'bon':
        return repair.sales!.run('voidOpeningBon', { bonId: entry.id, reason: why });
      case 'deposit':
        return repair.money.run('voidDepositOpening', { entryId: entry.id, reason: why });
      case 'kasbon':
        return repair.pay!.run('voidAdvance', { id: entry.id, reason: why });
    }
  };
  return {
    runner,
    reason,
    setReason,
    reasonError: tried ? problem : null,
    title: tn('repair.opening.cancel'),
    save: (onDone) => {
      setTried(true);
      if (problem !== null) return;
      void runner
        .run(() => run(reason.trim()).then(() => true))
        .then((done) => {
          if (done === true) onDone(tn('repair.opening.cancelled'));
        });
    },
  };
}

/** A kind this build and person can enter: its module is here. */
function kindAvailable(rt: RepairRuntime, kind: OpeningKind): boolean {
  if (kind === 'supplier') return rt.purchasing !== undefined;
  if (kind === 'kasbon') return rt.pay !== undefined;
  return rt.sales !== undefined;
}

// ── the import ───────────────────────────────────────────────────────────────────────────────────

/** Why a row of the sheet is left out, on top of what the sheet itself says (opening-sheet.ts). */
export type OpeningSkip = OpeningRowProblem | 'noEmployee' | 'twice' | 'exists';

export interface PlannedRow {
  readonly sheet: OpeningRow;
  readonly kind: OpeningKind | null;
  /** `add` is entered; `exists` is already in Bolusi; `fix` needs the sheet corrected. */
  readonly action: 'add' | 'exists' | 'fix';
  readonly reason: string | null;
  /** Who it is entered for: a supplier or customer Bolusi does not know yet is added with it. */
  readonly isNew: boolean;
  /**
   * The name Bolusi has for the customer the row's phone found, when the sheet names someone else:
   * entered under that customer, shown in the preview so a wrong number is caught before.
   */
  readonly savedAs: string | null;
}

const SKIP_COPY: Readonly<Record<OpeningSkip, RepairKey>> = {
  unknownKind: 'repair.opening.skip.unknownKind',
  noName: 'repair.opening.skip.noName',
  noAmount: 'repair.opening.skip.noAmount',
  noPhone: 'repair.opening.skip.noPhone',
  noNota: 'repair.opening.skip.noNota',
  noDue: 'repair.opening.skip.noDue',
  badDate: 'repair.opening.skip.badDate',
  dueBeforeDate: 'repair.opening.skip.dueBeforeDate',
  installmentAboveAmount: 'repair.opening.skip.installmentAboveAmount',
  noEmployee: 'repair.opening.skip.noEmployee',
  twice: 'repair.opening.skip.twice',
  exists: 'repair.opening.skip.exists',
};

/** What a preview row says under its name: why it is left out, or the name Bolusi already has. */
export function plannedNote(row: PlannedRow): string | null {
  if (row.reason !== null) return row.reason;
  return row.savedAs === null ? null : tn('repair.opening.savedAs', { name: row.savedAs });
}

/** A phone number as digits a customer is matched by: `0812…`, from `+62 812-…` too. */
export function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.startsWith('62') ? `0${digits.slice(2)}` : digits;
}

const nameKey = (name: string): string => normalizeText(name);

/** One person by both names: the same, or one the start of the other ("Markus", "Markus Wenda"). */
function sameName(a: string, b: string): boolean {
  const [x, y] = [nameKey(a), nameKey(b)];
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

/** A sheet's day (`YYYY-MM-DD`) as a bill day: its UTC midnight, as Belanja keeps them. */
export function billDayOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** A bon's due day as the moment it ends in the store's own time: due all of that day. */
export function bonDueOf(day: string): number {
  return billDayOf(day) - STORE_UTC_OFFSET_MS + DAY_MS - 1;
}

export interface OpeningImport {
  readonly phase: 'pick' | 'reading' | 'preview' | 'saving' | 'done';
  readonly fileName: string | null;
  /** Why the picked file could not be read, in words. */
  readonly fileProblem: string | null;
  readonly rows: readonly PlannedRow[];
  /** Rows to enter, by kind, with their total. */
  readonly adding: readonly {
    readonly kind: OpeningKind;
    readonly count: number;
    /** How many rows, and who is new to Bolusi: "2 baris · 1 pelanggan baru". */
    readonly facts: string;
    readonly total: number;
  }[];
  readonly addCount: number;
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly result: {
    readonly saved: number;
    readonly refused: readonly { readonly row: number; readonly reason: string }[];
  } | null;
  /** The platform brings its own file picker (`pick`); else the page offers a file input (`read`). */
  readonly canPick: boolean;
  readonly pick: () => Promise<void>;
  /** A file the page's own input picked. */
  readonly read: (file: { readonly name: string; readonly bytes: Uint8Array }) => Promise<void>;
  /**
   * Enters the rows. All entered: `onAllSaved` says so (a toast over the list) and the import is
   * over; some refused: the `done` phase lists them.
   */
  readonly run: (onAllSaved: (notice: string) => void) => Promise<void>;
  readonly reset: () => void;
  /** A filled-in example to start from, as an .xlsx. */
  readonly example: ListDownload;
}

export interface OpeningLookups {
  readonly suppliers: readonly SupplierRow[];
  readonly staff: readonly { readonly id: string; readonly name: string }[];
  readonly openings: OpeningData;
  readonly customerByPhone: ReadonlyMap<string, SaleCustomerRow>;
}

async function customerByPhone(
  rt: RepairRuntime,
  phones: readonly string[],
): Promise<ReadonlyMap<string, SaleCustomerRow>> {
  const found = new Map<string, SaleCustomerRow>();
  if (rt.sales === undefined) return found;
  for (const phone of new Set(phones.map(phoneKey))) {
    const page = await rt.sales.query('saleCustomers', { text: phone, limit: 50 });
    const match = page.rows.find((row) =>
      [row, ...row.joined].some((one) => one.phone !== null && phoneKey(one.phone) === phone),
    );
    if (match !== undefined) found.set(phone, match);
  }
  return found;
}

/** Who an opening kasbon may be entered for: the store's people, without its owners. */
async function kasbonStaff(rt: RepairRuntime): Promise<readonly PayPerson[]> {
  const { pay } = rt;
  if (pay === undefined) return [];
  return (await pay.staff()).filter(
    (person) => !pay.colleagueHasPermission(person.id, PAY_PERMISSION.manage),
  );
}

async function lookupsFor(rt: RepairRuntime, rows: readonly OpeningRow[]): Promise<OpeningLookups> {
  const [suppliers, staff, openings, customers] = await Promise.all([
    rt.purchasing === undefined
      ? []
      : rt.purchasing
          .query('listSuppliers', { text: '', includeArchived: true })
          .then((page) => page.rows as readonly SupplierRow[]),
    kasbonStaff(rt),
    readOpenings(rt),
    customerByPhone(
      rt,
      rows.flatMap((row) =>
        (row.kind === 'bon' || row.kind === 'deposit') && row.phone !== null ? [row.phone] : [],
      ),
    ),
  ]);
  return { suppliers, staff, openings, customerByPhone: customers };
}

/** What each row of the sheet would do, against what Bolusi already holds. */
export function planOpeningRows(
  rows: readonly OpeningRow[],
  lookups: OpeningLookups,
  available: (kind: OpeningKind) => boolean,
): PlannedRow[] {
  const standingBills = new Set(
    lookups.openings.bills
      .filter((bill) => bill.status === 'open')
      .map((bill) => `${nameKey(bill.supplierName)}|${nameKey(bill.supplierRef ?? '')}`),
  );
  const standingCustomers = new Set(
    lookups.openings.customers
      .filter((row) => row.voidedAt === null)
      .map((row) => `${row.kind}|${row.customerId}`),
  );
  const standingKasbons = new Set(
    lookups.openings.kasbons.filter((row) => row.voidedAt === null).map((row) => row.userId),
  );
  const staffByName = new Map(lookups.staff.map((person) => [nameKey(person.name), person.id]));
  const supplierNames = new Set(lookups.suppliers.map((row) => nameKey(row.name)));
  const seen = new Set<string>();
  const planned = (
    sheet: OpeningRow,
    action: PlannedRow['action'],
    skip: OpeningSkip | null,
    isNew = false,
    savedAs: string | null = null,
  ): PlannedRow => ({
    sheet,
    kind: sheet.kind,
    action,
    reason: skip === null ? null : tn(SKIP_COPY[skip]),
    isNew,
    savedAs,
  });
  return rows.map((row): PlannedRow => {
    if (row.problem !== null) return planned(row, 'fix', row.problem);
    const kind = row.kind!;
    if (!available(kind)) return planned(row, 'fix', 'unknownKind');
    let key: string;
    let exists: boolean;
    let isNew = false;
    let savedAs: string | null = null;
    if (kind === 'supplier') {
      key = `${nameKey(row.name)}|${nameKey(row.nota ?? '')}`;
      exists = standingBills.has(key);
      isNew = !supplierNames.has(nameKey(row.name));
    } else if (kind === 'kasbon') {
      const userId = staffByName.get(nameKey(row.name));
      if (userId === undefined) return planned(row, 'fix', 'noEmployee');
      key = userId;
      exists = standingKasbons.has(userId);
    } else {
      const customer = lookups.customerByPhone.get(phoneKey(row.phone!));
      key = phoneKey(row.phone!);
      exists = customer !== undefined && standingCustomers.has(`${kind}|${customer.id}`);
      isNew = customer === undefined;
      if (customer !== undefined && !sameName(row.name, customer.name)) savedAs = customer.name;
    }
    const sheetKey = `${kind}|${key}`;
    if (seen.has(sheetKey)) return planned(row, 'fix', 'twice');
    seen.add(sheetKey);
    return exists ? planned(row, 'exists', 'exists') : planned(row, 'add', null, isNew, savedAs);
  });
}

/** The example file: one row of each kind, as a person would fill it. */
function exampleDownload(): ListDownload {
  interface Example {
    readonly kind: string;
    readonly name: string;
    readonly phone: string | null;
    readonly nota: string | null;
    readonly date: string | null;
    readonly amount: number;
    readonly due: string | null;
    readonly installment: number | null;
    readonly note: string | null;
  }
  const header = (key: RepairKey) => tn(key);
  return listDownload<Example>(
    {
      title: tn('repair.opening.exampleTitle'),
      columns: [
        { kind: 'text', header: header('repair.opening.col.kind'), value: (r) => r.kind },
        { kind: 'text', header: header('repair.opening.col.name'), value: (r) => r.name },
        { kind: 'text', header: header('repair.opening.col.phone'), value: (r) => r.phone },
        { kind: 'text', header: header('repair.opening.col.nota'), value: (r) => r.nota },
        { kind: 'day', header: header('repair.opening.col.date'), value: (r) => r.date },
        { kind: 'rp', header: header('repair.opening.col.amount'), value: (r) => r.amount },
        { kind: 'day', header: header('repair.opening.col.due'), value: (r) => r.due },
        {
          kind: 'rp',
          header: header('repair.opening.col.installment'),
          value: (r) => r.installment,
        },
        { kind: 'text', header: header('repair.opening.col.note'), value: (r) => r.note },
      ],
    },
    async () => [
      {
        kind: tn('repair.opening.kind.supplier'),
        name: 'CV Sumber Jaya',
        phone: null,
        nota: 'SJ-0912',
        date: '2026-12-01',
        amount: 2_450_000,
        due: '2026-12-31',
        installment: null,
        note: null,
      },
      {
        kind: tn('repair.opening.kind.bon'),
        name: 'Yakobus Mandowen',
        phone: '0813-4455-6677',
        nota: null,
        date: null,
        amount: 400_000,
        due: '2026-12-20',
        installment: null,
        note: null,
      },
      {
        kind: tn('repair.opening.kind.deposit'),
        name: 'Ruth Wanma',
        phone: '0812-9988-7766',
        nota: null,
        date: null,
        amount: 150_000,
        due: null,
        installment: null,
        note: null,
      },
      {
        kind: tn('repair.opening.kind.kasbon'),
        name: 'Maria Kambu',
        phone: null,
        nota: null,
        date: null,
        amount: 750_000,
        due: null,
        installment: 250_000,
        note: null,
      },
    ],
  );
}

/** Pick the sheet, see what it would do, then enter it, row by row. */
export function useOpeningImport(): OpeningImport {
  const repair = useRepairRuntime();
  const [phase, setPhase] = useState<OpeningImport['phase']>('pick');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [rows, setRows] = useState<readonly PlannedRow[]>([]);
  const [progress, setProgress] = useState<OpeningImport['progress']>(null);
  const [result, setResult] = useState<OpeningImport['result']>(null);
  const turn = useRef(0);
  const pickSpreadsheet = repair.inventory?.pickSpreadsheet;

  const read = async (file: { name: string; bytes: Uint8Array }): Promise<void> => {
    const mine = (turn.current += 1);
    setPhase('reading');
    setFileName(file.name);
    setFileProblem(null);
    setResult(null);
    try {
      let cells: string[][];
      try {
        cells = /\.csv$/i.test(file.name)
          ? readCsvRows(csvText(file.bytes))
          : readXlsxRows(file.bytes);
      } catch (error) {
        if (error instanceof XlsxReadError) throw new FileProblem('repair.opening.problem.notRead');
        throw error;
      }
      const sheet = readOpeningSheet(cells);
      if (sheet.problem !== null) {
        throw new FileProblem(
          sheet.problem === 'noHeader'
            ? 'repair.opening.problem.noHeader'
            : 'repair.opening.problem.noRows',
        );
      }
      const lookups = await lookupsFor(repair, sheet.rows);
      if (turn.current !== mine) return;
      setRows(planOpeningRows(sheet.rows, lookups, (kind) => kindAvailable(repair, kind)));
      setPhase('preview');
    } catch (error) {
      if (turn.current !== mine) return;
      setFileProblem(
        error instanceof FileProblem
          ? tn(error.key)
          : translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
      );
      setPhase('pick');
    }
  };

  const enter = async (
    row: OpeningRow,
    made: { suppliers: Map<string, string>; customers: Map<string, string> },
    staff: readonly { readonly id: string; readonly name: string }[],
  ): Promise<void> => {
    const kind = row.kind!;
    const amount = row.amount!;
    if (kind === 'supplier') {
      const purchasing = repair.purchasing!;
      const key = nameKey(row.name);
      let supplierId = made.suppliers.get(key);
      if (supplierId === undefined) {
        const known = (
          (await purchasing.query('listSuppliers', { text: '', includeArchived: true }))
            .rows as readonly SupplierRow[]
        ).find((supplier) => nameKey(supplier.name) === key);
        supplierId =
          known?.id ??
          (
            (await purchasing.run('addSupplier', {
              name: row.name,
              phone: row.phone,
              note: null,
            })) as {
              supplierId: string;
            }
          ).supplierId;
        made.suppliers.set(key, supplierId);
      }
      await purchasing.run('recordOpeningBill', {
        supplierId,
        supplierRef: row.nota,
        billedOn: billDayOf(row.date ?? todayDay()),
        dueOn: row.due === null ? null : billDayOf(row.due),
        amount,
        note: row.note,
      });
      return;
    }
    if (kind === 'kasbon') {
      const userId = staff.find((person) => nameKey(person.name) === nameKey(row.name))!.id;
      await repair.pay!.run('giveAdvance', {
        userId,
        amount,
        account: 'opening_balance',
        reason: row.note ?? tn('repair.opening.kasbonReason'),
        installment: row.installment ?? amount,
      });
      return;
    }
    const sales = repair.sales!;
    const phone = phoneKey(row.phone!);
    let customerId = made.customers.get(phone);
    if (customerId === undefined) {
      customerId = (
        (await sales.run('addSaleCustomer', { name: row.name, phone: row.phone })) as {
          customerId: string;
        }
      ).customerId;
      made.customers.set(phone, customerId);
    }
    if (kind === 'bon') {
      await sales.run('recordOpeningBon', {
        customerId,
        amount,
        dueOn: bonDueOf(row.due!),
        note: row.note,
      });
    } else {
      await repair.money.run('openDeposit', { customerId, amount, note: row.note });
    }
  };

  const run = async (onAllSaved: (notice: string) => void): Promise<void> => {
    const adding = rows.filter((row) => row.action === 'add');
    if (adding.length === 0 || phase === 'saving') return;
    setPhase('saving');
    setProgress({ done: 0, total: adding.length });
    const staff = await kasbonStaff(repair);
    const made = { suppliers: new Map<string, string>(), customers: new Map<string, string>() };
    // Customers already known are entered under their own record.
    for (const [phone, customer] of (
      await lookupsFor(
        repair,
        adding.map((row) => row.sheet),
      )
    ).customerByPhone) {
      made.customers.set(phone, customer.id);
    }
    const refused: { row: number; reason: string }[] = [];
    let saved = 0;
    for (const [at, row] of adding.entries()) {
      try {
        await enter(row.sheet, made, staff);
        saved += 1;
      } catch (error) {
        refused.push({
          row: row.sheet.row,
          reason: translateFailure(refusalKeyOf(error) ?? errorCodeOrUnexpected(error)),
        });
      }
      setProgress({ done: at + 1, total: adding.length });
    }
    setProgress(null);
    if (refused.length === 0) {
      onAllSaved(tn('repair.opening.saved', { count: String(saved) }));
      return;
    }
    setResult({ saved, refused });
    setPhase('done');
  };

  const adding = OPENING_KINDS.map((kind) => {
    const of = rows.filter((row) => row.action === 'add' && row.kind === kind);
    // Whoever Bolusi does not know yet is added with their rows: said once each.
    const added = new Set(
      of
        .filter((row) => row.isNew)
        .map((row) => (kind === 'supplier' ? nameKey(row.sheet.name) : phoneKey(row.sheet.phone!))),
    ).size;
    const facts = [tn('repair.opening.rows', { count: String(of.length) })];
    if (added > 0) {
      facts.push(
        tn(kind === 'supplier' ? 'repair.opening.newSuppliers' : 'repair.opening.newCustomers', {
          count: String(added),
        }),
      );
    }
    return {
      kind,
      count: of.length,
      facts: facts.join(' · '),
      total: of.reduce((sum, row) => sum + row.sheet.amount!, 0),
    };
  }).filter((group) => group.count > 0);

  return {
    phase,
    fileName,
    fileProblem,
    rows,
    adding,
    addCount: adding.reduce((sum, group) => sum + group.count, 0),
    progress,
    result,
    canPick: pickSpreadsheet !== undefined,
    pick: async () => {
      const file = await pickSpreadsheet?.('opening');
      if (file != null) await read(file);
    },
    read,
    run,
    reset: () => {
      turn.current += 1;
      setPhase('pick');
      setRows([]);
      setFileName(null);
      setFileProblem(null);
      setResult(null);
      setProgress(null);
    },
    example: exampleDownload(),
  };
}

/** Today in the store's own days, `YYYY-MM-DD`, for a supplier's nota with no date. */
function todayDay(): string {
  return new Date(Date.now() + STORE_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/** Why a picked file cannot be imported, as a catalog key. */
class FileProblem extends Error {
  constructor(readonly key: RepairKey) {
    super(key);
  }
}
