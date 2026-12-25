// What one answer of Tanya AI is to remember or forget (docs/ai.md, "What it remembers"): each change
// is checked against what is already kept and the changes before it, and made only once the answer is
// kept. Only what the person says is remembered, never what was looked up.
import { AI_MEMORIES_MAX } from '@bolusi/schemas';

import { unknownFigures } from './figure-check.js';
import type { Memory } from './memories.js';

export type MemoryChange =
  | {
      readonly kind: 'remember';
      readonly text: string;
      readonly replaces?: string;
      readonly shared?: boolean;
    }
  | { readonly kind: 'forget'; readonly id: string };

/** What the book reads of a note that is kept. */
export type Kept = Pick<Memory, 'id' | 'text' | 'shared'>;

const NO_SUCH = 'Nothing remembered has that id, or it is not theirs to change.';

const SECRET =
  /\b(?:pin(?:nya)?|otp|passw\w*|passcode|sandi\w*|nik|rekening\w*)\b|\bkode (?:akses|brankas|pintu|wifi|masuk)/i;
/** Digits written together or in groups, as people write a phone, an account or a KTP. */
const DIGITS = /\d(?:[ .-]?\d)+/g;
/** An amount, a day, or two years. */
const NOT_SECRET = /^(?:\d{1,3}(?:\.\d{3})+|\d{4}-\d{2}-\d{2}|(?:19|20)\d{2}-(?:19|20)\d{2})$/;
/** Money, or a share of it. */
const MONEY =
  /\brp(?=[\W\d]|$)|\d\s*(?:rb|ribu|jt|juta|m|miliar|milyar)\b|\d{1,3}(?:\.\d{3})+|%|\bpersen\b/i;

/** Passwords and long numbers (a PIN, a phone, an account, a KTP) are nobody's to remember. */
const isSecret = (text: string): boolean =>
  SECRET.test(text) ||
  (text.match(DIGITS) ?? []).some(
    (one) => !NOT_SECRET.test(one) && one.replace(/\D/g, '').length >= 6,
  );

/** Why a note may not be kept as worded, for the model; null when it may. */
export function unfit(text: string, shared: boolean, said: readonly string[]): string | null {
  if (/\[\[P\d+\]\]/.test(text)) {
    return 'Customers are not remembered. Say so, or remember it without them.';
  }
  if (isSecret(text)) return 'PINs, passwords and personal numbers are never kept. Say so.';
  if (shared && MONEY.test(text)) {
    return 'What everyone sees holds no amounts of money. Remember it for this person only, and say so.';
  }
  return unknownFigures(text, said).length > 0
    ? 'Only figures the person said are remembered, never ones looked up. Say so.'
    : null;
}

const noteWords = (text: string): string[] => text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];

/** Whether most of a note's words are the person's own. */
function saidBy(text: string, said: readonly string[]): boolean {
  const own = new Set(said.flatMap(noteWords));
  const words = noteWords(text);
  return words.filter((word) => own.has(word)).length * 2 > words.length;
}

/** Words by which a person asks for something remembered to go, or says it is wrong. */
const FORGETS =
  /lupa|hapus|buang|hilang|batal|ingat|catat|salah|keliru|tidak lagi|udah (nggak|gak|tidak)|forget|delete|remove|remember|wrong/i;
const NOT_ASKED_TO_FORGET =
  'The person did not ask you to forget anything. Leave it, and do not say it is forgotten.';

export class NoteBook {
  readonly changes: MemoryChange[] = [];
  /** Whether the last thing asked for was not taken: the answer must say so. */
  refused = false;
  #lookedUp = false;

  /**
   * `said`: everything the person wrote in this conversation. `toldOthers`: the model reads what
   * other people wrote, so a note must be in the person's own words.
   */
  constructor(
    private readonly said: readonly string[],
    private toldOthers = false,
  ) {}

  /**
   * From here on the model has read the business's data, whose words must not be remembered.
   * `typed`: some of it was written by other people.
   */
  lookedUp(typed: boolean): void {
    this.#lookedUp = true;
    this.toldOthers ||= typed;
  }

  /**
   * Takes it to remember; or why not, for the model. `kept`: what the person may change; `owner`:
   * whether the business's notes are theirs.
   */
  remember(
    text: string,
    options: { readonly replaces?: string | undefined; readonly shared?: boolean | undefined },
    kept: readonly Kept[],
    owner: boolean,
  ): string | null {
    const { replaces } = options;
    const shared = options.shared === true;
    return this.#take(
      {
        kind: 'remember',
        text,
        ...(replaces === undefined ? {} : { replaces }),
        ...(shared ? { shared } : {}),
      },
      this.#refusal(text, replaces, shared, kept, owner),
    );
  }

  /** Takes it to forget; or why not, for the model. */
  forget(id: string, kept: readonly Kept[]): string | null {
    const asked = !this.toldOthers || this.said.some((one) => FORGETS.test(one));
    return this.#take(
      { kind: 'forget', id },
      !asked ? NOT_ASKED_TO_FORGET : this.#has(id, kept) ? null : NO_SUCH,
    );
  }

  #take(change: MemoryChange, refusal: string | null): string | null {
    if (refusal === null) this.changes.push(change);
    this.refused = refusal !== null;
    return refusal;
  }

  #refusal(
    text: string,
    replaces: string | undefined,
    shared: boolean,
    kept: readonly Kept[],
    owner: boolean,
  ): string | null {
    if (this.#lookedUp) {
      return 'Nothing is remembered after looking things up. Say you did not note it, and that they can tell you again on its own.';
    }
    if (shared && !owner) {
      return 'Only an owner tells you things for everyone. Remember it for this person only, and say so.';
    }
    const own = kept.filter((one) => one.id === replaces).map((one) => one.text);
    const wrong = unfit(text, shared, [...this.said, ...own]);
    if (wrong !== null) return wrong;
    if (this.toldOthers && !saidBy(text, this.said)) {
      return 'The person did not say this themselves. Say you did not note it.';
    }
    if (replaces !== undefined) {
      if (!this.#has(replaces, kept)) return NO_SUCH;
      return kept.find((one) => one.id === replaces)!.shared === shared
        ? null
        : 'A note for everyone and one for this person do not replace each other. Remember it without replaces.';
    }
    const added = this.changes.filter(
      (one) => one.kind === 'remember' && (one.shared === true) === shared,
    ).length;
    return kept.filter((one) => one.shared === shared && this.#has(one.id, kept)).length + added >=
      AI_MEMORIES_MAX
      ? 'The list is full. Say so: they can delete some of it under "Yang diingat".'
      : null;
  }

  /** Whether it is remembered and no change before this one takes it away. */
  #has(id: string, kept: readonly Kept[]): boolean {
    return (
      kept.some((one) => one.id === id) &&
      !this.changes.some((one) => (one.kind === 'forget' ? one.id : one.replaces) === id)
    );
  }
}
