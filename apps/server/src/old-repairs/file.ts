// The file of one store's old servisan (apps/server/old-repairs/export.sql), a JSON object a line.
// Every line is checked before anything is written; an error names the line, never what is in it.
import { storeDayBounds } from '@bolusi/schemas';
import { z } from 'zod';

import { phoneFinder, repairTypesIn, saysEnteredTwice, type Phone } from './words.js';

/** The old system's statuses. "Tidak jadi" is both cancelled and not repairable. */
const STATUS = {
  'Sedang dikerjakan': 'open',
  Pending: 'open',
  'Jadi (Belum diambil)': 'done',
  'Jadi (Sudah diambil)': 'done',
  'Tidak jadi (Belum diambil)': 'cancelled',
  'Tidak jadi (Sudah diambil)': 'cancelled',
} as const;
type OldStatus = keyof typeof STATUS;

const zMs = z.number().int().positive();
const zRupiah = z.number().int().min(0);
const zText = z.string().trim();
const zLine = z.strictObject({
  number: z.string().regex(/^\d+$/),
  enteredAt: zMs,
  returnedAt: zMs.nullable(),
  status: z.enum(Object.keys(STATUS) as [OldStatus, ...OldStatus[]]),
  customerName: zText,
  phone: zText,
  device: zText,
  repair: zText,
  condition: zText,
  note: zText,
  technician: zText,
  takenBy: zText,
  price: zRupiah,
  downPayment: zRupiah,
  parts: z.array(z.strictObject({ name: zText, cost: zRupiah })),
});

export interface OldRepair extends Omit<z.infer<typeof zLine>, 'status'> {
  readonly status: (typeof STATUS)[OldStatus];
  readonly enteredTwice: boolean;
  readonly brand: string | null;
  readonly model: string | null;
  readonly repairTypes: readonly string[] | null;
}

export interface OldFile {
  /** Those entered before the store's first day in Bolusi. */
  readonly repairs: readonly OldRepair[];
  /** How many were entered from that day on, and are left out. */
  readonly after: number;
}

/** The first instant of a store's first day in Bolusi (`2027-01-05`). */
export function firstDayStart(until: string): number {
  const noon = Date.parse(`${until}T12:00:00+09:00`);
  if (Number.isNaN(noon)) throw new Error(`${until} is no day`);
  return storeDayBounds(noon).start;
}

/** Reads a store's file; `until` is its first day in Bolusi. */
export function readOldFile(text: string, until: string, catalog: readonly Phone[]): OldFile {
  const phoneOf = phoneFinder(catalog);
  const before = firstDayStart(until);
  const repairs: OldRepair[] = [];
  const numbers = new Set<string>();
  let after = 0;
  for (const [at, raw] of text.split('\n').entries()) {
    if (raw.trim() === '') continue;
    const wrong = (what: string): Error => new Error(`line ${String(at + 1)}: ${what}`);
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw wrong('not JSON');
    }
    const parsed = zLine.safeParse(json);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw wrong(`${issue?.path.join('.') ?? ''} is not as expected (${issue?.code ?? ''})`);
    }
    const { status, ...line } = parsed.data;
    if (numbers.has(line.number)) throw wrong('its number is in the file twice');
    numbers.add(line.number);
    if (line.enteredAt >= before) {
      after += 1;
      continue;
    }
    const phone = phoneOf(line.device);
    repairs.push({
      ...line,
      status: STATUS[status],
      // Entered as already collected, the old system dated the pickup a moment before the entry.
      returnedAt: line.returnedAt === null ? null : Math.max(line.returnedAt, line.enteredAt),
      enteredTwice: STATUS[status] === 'cancelled' && saysEnteredTwice(line.note),
      brand: phone?.brand ?? null,
      model: phone?.model ?? null,
      repairTypes: repairTypesIn(line.repair),
    });
  }
  return { repairs, after };
}
