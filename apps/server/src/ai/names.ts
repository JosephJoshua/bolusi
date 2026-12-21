// Customers' names stay out of what a model is sent (docs/ai.md, "What AI may do"): it reads and
// writes `[[P3]]`, and the server puts the name back before anyone sees the answer. The same
// customer keeps the same mark through a conversation, so "yang tadi" still means them.

const MARK = /\[\[(P\d+)\]\]/g;
/** An unfinished mark at the end of a text still being written. */
const OPEN_MARK = /\[(?:\[(?:[A-Z]\d*\]?)?)?$/;

export class NameBook {
  readonly #names: Map<string, string>;
  readonly #marks = new Map<string, string>();

  /** `known`: the marks given earlier in the conversation, by mark. */
  constructor(known: Readonly<Record<string, string>> = {}) {
    this.#names = new Map(Object.entries(known));
    for (const [mark, name] of this.#names) this.#marks.set(name, mark);
  }

  /** The mark that stands for a name in what the model reads; null for no name. */
  mark(name: string | null): string | null {
    const known = name?.trim() ?? '';
    if (known === '') return null;
    let mark = this.#marks.get(known);
    if (mark === undefined) {
      const last = Math.max(0, ...[...this.#names.keys()].map((one) => Number(one.slice(1))));
      mark = `P${String(last + 1)}`;
      this.#marks.set(known, mark);
      this.#names.set(mark, known);
    }
    return `[[${mark}]]`;
  }

  /** The model's text as people read it. A mark it made up is left out. */
  reveal(text: string): string {
    return text.replace(MARK, (_, mark: string) => this.#names.get(mark) ?? '');
  }

  /** {@link reveal} for a text still being written: a mark not finished yet is held back. */
  revealSoFar(text: string): string {
    return this.reveal(text.replace(OPEN_MARK, ''));
  }

  /** An answer people read, as the model may read it again. */
  hide(text: string): string {
    let hidden = text;
    // Longest first, so "Maria Kambu" is not left as "[[P1]] Kambu".
    for (const [name, mark] of [...this.#marks].sort((a, b) => b[0].length - a[0].length)) {
      hidden = hidden.replaceAll(name, `[[${mark}]]`);
    }
    return hidden;
  }

  toJSON(): Record<string, string> {
    return Object.fromEntries(this.#names);
  }
}
