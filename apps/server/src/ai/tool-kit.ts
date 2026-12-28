// What every tool of Tanya AI is made with (ask-tools.ts, app-tools.ts): who is asking, what a tool
// is and answers with, and the stores and days it reads.
import type { TenantDb } from '@bolusi/db-server';
import {
  type App,
  storeDayOf,
  type AiDraft,
  type AskChoice,
  type AskLook,
  type AskRecordKind,
  type AppScreen,
  type AskSource,
} from '@bolusi/schemas';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { z } from 'zod';

import type { FileAsked } from './ask-files.js';
import { dayStart } from './catalog.js';
import type { OfferedRepair } from './intake-draft.js';
import type { Memory } from './memories.js';
import type { NameBook } from './names.js';
import type { NoteBook } from './notes.js';
import type { FoundOver } from './records.js';
import type { StoreNamed } from './transfer-draft.js';

const DAY_MS = 86_400_000;
const STORE_OFFSET_MS = 9 * 3_600_000;

/** Who is asking, and what they may read and do. */
export interface AskPerson {
  readonly tenantId: string;
  readonly userId: string;
  /** The store the asking device belongs to: work is filled in for it. */
  readonly storeId: string;
  /** What they ask on: the screens differ a little. */
  readonly app: App;
  /** The stores they may ask about, by name. */
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  /** Of those, the stores where they hold a permission. */
  readonly readable: (permission: string) => Promise<readonly string[]>;
  /** Whether they hold a permission in one of those stores, as the app's own reads ask it. */
  readonly holds: (permission: string, storeId: string) => boolean;
  /** How far they may use it there: 0 when not held, null when not limited. */
  readonly limitOf: (permission: string, storeId: string) => number | null;
  /** The roles they hold in a store. */
  readonly rolesIn: (storeId: string) => readonly string[];
  /** The stores whose Laporan they may read. */
  readonly reportStoreIds: readonly string[];
  /** The store-cost categories, or null when they may not take money out of this store's drawer. */
  readonly costCategories: readonly { readonly id: string; readonly name: string }[] | null;
  /** The suppliers, or null when they may not order parts in this store. */
  readonly suppliers: readonly { readonly id: string; readonly name: string }[] | null;
  /** The other stores goods of this one can go to, or null when they may not send any. */
  readonly sendsTo: readonly StoreNamed[] | null;
  /** Whether they may take a phone in at this store. */
  readonly takesIn: boolean;
  /** Whether they may change the prices of servisan, or of goods: the business's or this store's. */
  readonly pricesRepairs: boolean;
  readonly pricesGoods: boolean;
  /** The repairs this store offers, or null when they neither take a phone in nor price one. */
  readonly repairs: readonly OfferedRepair[] | null;
  /** Whether they may message this store's servisan customers. */
  readonly messagesCustomers: boolean;
  /** Whether they hold an owner's powers: what everyone should know is theirs to say. */
  readonly owner: boolean;
  /** Whether what they ask is learned from without being told to. */
  readonly learns: boolean;
  /** What is remembered for them and for the business, oldest first. */
  readonly memories: readonly Memory[];
}

/** A permission an answer was read with, in the stores it covered. */
export interface PermissionRead {
  readonly permission: string;
  readonly storeIds: readonly string[];
}

/** The conversations of Chat an answer was read from, and the messages of them it was told. */
export interface ChatRead {
  readonly chats: readonly string[];
  readonly messages: readonly string[];
}

/** The linked WhatsApp numbers an answer was read from, and the messages of them it was told. */
export interface WhatsAppRead {
  readonly numbers: readonly string[];
  readonly whatsApp: readonly string[];
}

/** What an answer was read with: it is shown again only to someone who may still read all of it. */
export type AskRead = PermissionRead | ChatRead | WhatsAppRead;

type SourceOf<T> = T extends unknown ? Omit<T, 'ref'> : never;

/** What came of a tool: what the model reads, and what the answer keeps of it. */
export interface ToolOutcome {
  readonly result: unknown;
  readonly source?: SourceOf<AskSource>;
  /** It holds what only a model on a paid key may be sent, though the tool is not always private. */
  readonly private?: true;
  /** With a screen as its source: every screen found that they may open, the likeliest first. */
  readonly screens?: readonly AppScreen[];
  readonly reads?: readonly AskRead[];
  /** Work filled in: the answer is this, for the person to check. */
  readonly draft?: AiDraft;
  /** The work filled in changes what was filled in earlier here, rather than adding to it. */
  readonly corrects?: boolean;
  /**
   * The person lets go of the work the last answer filled in, all of it, or the one of a kind or
   * words they name, instead of saving it.
   */
  readonly drops?:
    'last' | 'all' | { readonly work?: AiDraft['kind'] | undefined; readonly words?: string };
  /** The draft of the reminder, already on, that this one takes the place of. */
  readonly insteadOf?: string;
  /** The model gave no amount at all, rather than one that cannot be used. */
  readonly amountLeftOut?: boolean;
  /** The parts of the list the one part of an order may be, when it is not clear which. */
  readonly readings?: readonly string[];
  /** The question reads two ways: this is asked back, with choices to tap. */
  readonly ask?: { readonly question: string; readonly choices: readonly AskChoice[] };
}

export interface ToolRun {
  /** The person's own words: the question, after the one it answers a question back to. */
  readonly said: string;
  /** What they ask in this question: the question, or the one it answers a question back to with it. */
  readonly words: string;
  /** What was filled in earlier in this conversation, newest first. */
  readonly earlier: readonly AiDraft[];
  readonly db: TenantDb;
  readonly person: AskPerson;
  readonly names: NameBook;
  readonly notes: NoteBook;
  /** The files sent in this conversation, as they were read. */
  readonly files: readonly FileAsked[];
  readonly now: number;
  /**
   * Whether a model on a paid key can answer: a free key's provider may learn from what it is sent,
   * so a private tool runs only with one.
   */
  readonly paidKey: boolean;
}

export interface Tool<A> {
  readonly description: string;
  readonly args: z.ZodType<A>;
  /** Reads what is about people (pay, attendance, chats): only a paid key's model may be sent it. */
  readonly private?: true;
  /**
   * Its result holds only figures, names of lists and the app's own words. Any other tool may return
   * what a customer or a colleague typed, so after it only the person's own words are remembered.
   */
  readonly typed?: false;
  /** What the person sees it is doing. */
  readonly look: (args: A) => AskLook | null;
  readonly run: (args: A, on: ToolRun) => Promise<ToolOutcome>;
}

/** A tool said no: the model is told why, and can try another way or say so. */
export class ToolRefusal extends Error {
  /** `reads`: what the reason itself was worded from, when it names what the person may read. */
  constructor(
    message: string,
    readonly reads?: readonly AskRead[],
  ) {
    super(message);
  }
}

export const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('YYYY-MM-DD');

export const storeIds = z
  .array(z.string())
  .optional()
  .describe('ids of only these stores; leave out for every store');
export const tool = <A>(one: Tool<A>): Tool<A> => one;

/** The stores asked where the person holds any of `permissions`; refused when there are none. */
export async function storesFor(
  { person }: ToolRun,
  permissions: string | readonly string[],
  asked: readonly string[] | undefined,
): Promise<readonly string[]> {
  const held = await Promise.all([permissions].flat().map((one) => person.readable(one)));
  const allowed = [...new Set(held.flat())];
  if (allowed.length === 0) {
    throw new ToolRefusal(
      [permissions].flat().includes(MONEY_PERMISSION.recordAccountMoney)
        ? 'Bolusi records this, but only the owner sees money of bank accounts (bank fees, moves, rates). Say exactly that; never say it is not recorded.'
        : 'Bolusi records this, but this person is not allowed to read it.',
    );
  }
  if (asked === undefined || asked.length === 0) return allowed;
  const outside = asked.filter((id) => !allowed.includes(id));
  if (outside.length > 0) {
    const names = person.stores.filter((one) => outside.includes(one.id)).map((one) => one.name);
    throw new ToolRefusal(
      `This person is not allowed to read this for ${names.length === 0 ? 'that store' : names.join(', ')}.`,
    );
  }
  return asked;
}

export function over(
  from: string | undefined,
  to: string | undefined,
  now: number,
): FoundOver | undefined {
  if (from === undefined && to === undefined) return undefined;
  const start = from ?? '2000-01-01';
  const fromMs = dayStart(start);
  const beforeMs = dayStart(to ?? storeDayOf(now)) + DAY_MS;
  if (!(fromMs < beforeMs)) throw new ToolRefusal('"from" is after "to".');
  return { fromMs, beforeMs };
}

export const found = (on: ToolRun, ids: readonly string[]) => ({
  storeIds: ids,
  storeNames: new Map(on.person.stores.map((store) => [store.id, store.name])),
  now: on.now,
});

/** A record list as the model reads it: its rows, and that there are more when it was cut. */
export function listed(rows: readonly unknown[], count: number, more: object = {}): object {
  return {
    found: count,
    ...(count > rows.length ? { listed: rows.length } : {}),
    ...more,
    rows,
  };
}

export const at = (ms: number | null): string | null => (ms === null ? null : storeDayOf(ms));
/** The store's day and clock: "2026-12-22 14:05". */
export const clock = (ms: number): string =>
  new Date(ms + STORE_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
export const looks = (kind: AskRecordKind, words?: string): AskLook => ({
  kind,
  ...(words === undefined || words.trim() === '' ? {} : { words: words.trim().slice(0, 80) }),
});

export const digits = (text: string): string => text.replace(/\D/g, '');

/** Every word of `words` is in `text`; no words match everything. */
export function says(text: string, words: string | undefined): boolean {
  const lower = text.toLowerCase();
  return (words ?? '')
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter((word) => word !== '' && !HONORIFICS.has(word))
    .every((word) => lower.includes(word));
}
const HONORIFICS: ReadonlySet<string> = new Set([
  'pak',
  'bapak',
  'bu',
  'ibu',
  'kak',
  'mas',
  'mbak',
]);

/** The words of a text, lowercase, without a "pak" or "bu". */
export const wordsIn = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\d]+/u)
    .filter((word) => word !== '' && !HONORIFICS.has(word));

/**
 * The ones a name means: those named exactly so, else those holding each of its words whole, else
 * those with words starting so. "Ani" is never Rani, and no Anita while there is an Ani.
 */
export function namedSo<T extends { readonly name: string }>(
  all: readonly T[],
  asked: string,
): T[] {
  const words = wordsIn(asked);
  if (words.length === 0) return [];
  const exact = all.filter((one) => wordsIn(one.name).join(' ') === words.join(' '));
  if (exact.length > 0) return exact;
  const whole = all.filter((one) => words.every((word) => wordsIn(one.name).includes(word)));
  if (whole.length > 0) return whole;
  return all.filter((one) =>
    words.every((word) => wordsIn(one.name).some((part) => part.startsWith(word))),
  );
}
