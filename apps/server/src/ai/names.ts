// Customers' names stay out of what a model is sent (docs/ai.md, "What AI may do"): it reads and
// writes `[[P3]]`, and the server puts the name back before anyone sees the answer. The same
// customer keeps the same mark through a conversation, so "yang tadi" still means them.

const MARK = /\[\[(P\d+)\]\]/g;
/** A name too short to be told from other words, or only a number people also write as an amount. */
const COMMON = /^(?:[^\p{L}\d]*[\p{L}\d]?[^\p{L}\d]*[\p{L}\d]?[^\p{L}\d]*|[\d.,\s]{0,8})$/u;
const escaped = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

  /**
   * What people wrote or read, as the model may read it: each whole name in it is its mark. A name of
   * one or two letters, or a short number, is hidden only where it is all there is.
   */
  hide(text: string): string {
    const whole = this.#marks.get(text.trim());
    if (whole !== undefined) return `[[${whole}]]`;
    // Longest first, so "Maria Kambu" is not left as "[[P1]] Kambu"; a mark already there stays.
    const names = [...this.#marks.keys()]
      .filter((name) => !COMMON.test(name))
      .sort((a, b) => b.length - a.length)
      .map(escaped);
    if (names.length === 0) return text;
    const any = new RegExp(
      `\\[\\[P\\d+\\]\\]|(?<![\\p{L}\\d])(?:${names.join('|')})(?![\\p{L}\\d])`,
      'gu',
    );
    return text.replace(any, (found) => {
      const mark = this.#marks.get(found);
      return mark === undefined ? found : `[[${mark}]]`;
    });
  }

  toJSON(): Record<string, string> {
    return Object.fromEntries(this.#names);
  }
}
