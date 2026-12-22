// What one answer of Tanya AI is to remember or forget (docs/ai.md, "What it remembers"): each change
// is checked against what the person already has and the changes before it, and made only once the
// answer is kept. Only what the person says is remembered, never what was looked up.
import { AI_MEMORIES_MAX, type AiMemory } from '@bolusi/schemas';

import { unknownFigures } from './figure-check.js';

export type MemoryChange =
  | { readonly kind: 'remember'; readonly text: string; readonly replaces?: string }
  | { readonly kind: 'forget'; readonly id: string };

const NO_SUCH = 'Nothing remembered has that id.';

export class NoteBook {
  readonly changes: MemoryChange[] = [];
  /** Whether the last thing asked for was not taken: the answer must say so. */
  refused = false;
  #lookedUp = false;

  /** `said`: everything the person wrote in this conversation. */
  constructor(private readonly said: readonly string[]) {}

  /** From here on the model has read the business's data, whose words must not be remembered. */
  lookedUp(): void {
    this.#lookedUp = true;
  }

  /** Takes it to remember; or why not, for the model. */
  remember(text: string, replaces: string | undefined, kept: readonly AiMemory[]): string | null {
    return this.#take(
      { kind: 'remember', text, ...(replaces === undefined ? {} : { replaces }) },
      this.#refusal(text, replaces, kept),
    );
  }

  /** Takes it to forget; or why not, for the model. */
  forget(id: string, kept: readonly AiMemory[]): string | null {
    return this.#take({ kind: 'forget', id }, this.#has(id, kept) ? null : NO_SUCH);
  }

  #take(change: MemoryChange, refusal: string | null): string | null {
    if (refusal === null) this.changes.push(change);
    this.refused = refusal !== null;
    return refusal;
  }

  #refusal(text: string, replaces: string | undefined, kept: readonly AiMemory[]): string | null {
    if (/\[\[P\d+\]\]/.test(text)) {
      return 'Customers are not remembered. Say so, or remember it without them.';
    }
    if (this.#lookedUp) {
      return 'Nothing is remembered after looking things up. Say you did not note it, and that they can tell you again on its own.';
    }
    const own = kept.filter((one) => one.id === replaces).map((one) => one.text);
    if (unknownFigures(text, [...this.said, ...own]).length > 0) {
      return 'Only figures the person said are remembered, never ones looked up. Say so.';
    }
    if (replaces !== undefined) return this.#has(replaces, kept) ? null : NO_SUCH;
    const added = this.changes.filter((one) => one.kind === 'remember').length;
    return kept.filter((one) => this.#has(one.id, kept)).length + added >= AI_MEMORIES_MAX
      ? 'The list is full. Say so: they can delete some of it under "Yang diingat".'
      : null;
  }

  /** Whether it is remembered and no change before this one takes it away. */
  #has(id: string, kept: readonly AiMemory[]): boolean {
    return (
      kept.some((one) => one.id === id) &&
      !this.changes.some((one) => (one.kind === 'forget' ? one.id : one.replaces) === id)
    );
  }
}
