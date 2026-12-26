// The owner's search words as an editor holds them, the same on the phone and the PC: one row per
// group, its words typed in one field and separated by commas ("aki, baterai"). What the rows save
// as, what is wrong with them, and which words a term also finds with them and the shop vocabulary.
import {
  cleanShopWords,
  memberKey,
  SHOP_VOCABULARY,
  SHOP_WORD_LIMITS,
  type SynonymGroups,
} from '@bolusi/core';

export interface WordsRow {
  /** Stable while the row is on screen; never saved. */
  readonly key: string;
  readonly text: string;
  /** The saved group the row started as; absent for a row added here. */
  readonly saved?: string;
}

export interface WordsEditorState {
  readonly rows: readonly WordsRow[];
  /** The next row key. */
  readonly next: number;
}

/** What is wrong with one row, in the order a person fixes it. */
export type WordsRowProblem =
  | { readonly kind: 'tooFew' }
  | { readonly kind: 'tooManyWords'; readonly member: string }
  | { readonly kind: 'tooLong'; readonly member: string }
  | { readonly kind: 'tooManyMembers' };

export interface WordsProblems {
  readonly rows: ReadonlyMap<string, WordsRowProblem>;
  /** More groups than a business may keep. */
  readonly tooManyGroups: boolean;
}

/** The words of one row's field: split on commas, trimmed, blanks dropped. */
export function rowMembers(text: string): string[] {
  return text
    .split(/[,;\n]/)
    .map((member) => member.trim().replace(/\s+/g, ' '))
    .filter((member) => memberKey(member) !== '');
}

export function editorFrom(groups: SynonymGroups): WordsEditorState {
  return {
    rows: groups.map((group, index) => {
      const text = group.join(', ');
      return { key: `r${String(index)}`, text, saved: text };
    }),
    next: groups.length,
  };
}

/**
 * The rows when the saved groups change from `before` to `after` underneath them (another device's
 * save): a group added there joins them, one removed there goes unless it was edited here, and what
 * was typed, added or removed here stays. Rows keep their keys, so the one being typed in keeps the
 * cursor.
 */
export function rebaseWords(
  state: WordsEditorState,
  before: SynonymGroups,
  after: SynonymGroups,
): WordsEditorState {
  const was = new Set(before.map((group) => group.join(', ')));
  const now = after.map((group) => group.join(', '));
  const typed = state.rows.filter(
    (row) => row.saved === undefined || (row.text !== row.saved && !now.includes(row.saved)),
  );
  let next = state.next;
  const saved = now.flatMap((text): WordsRow[] => {
    const row = state.rows.find((one) => one.saved === text);
    if (row !== undefined) return [row];
    // Removed here.
    if (was.has(text)) return [];
    return [{ key: `r${String(next++)}`, text, saved: text }];
  });
  return { rows: [...typed, ...saved], next };
}

/** What the rows save as: the cleaned groups, empty rows gone. */
export function groupsOf(state: WordsEditorState): string[][] {
  return cleanShopWords(state.rows.map((row) => rowMembers(row.text)));
}

/**
 * Whether the rows differ from `saved`: in what they save as, or in a typed row that cannot be
 * saved yet ("lcd" alone), so the save can say what is wrong instead of staying shut.
 */
export function changedFrom(state: WordsEditorState, saved: SynonymGroups): boolean {
  const typed = state.rows.map((row) => rowMembers(row.text)).filter((row) => row.length > 0);
  return (
    JSON.stringify(groupsOf(state)) !== JSON.stringify(cleanShopWords(saved)) ||
    typed.some((row) => rowProblem(row.join(', ')) !== null)
  );
}

const words = (member: string): number => memberKey(member).split(' ').length;

function rowProblem(text: string): WordsRowProblem | null {
  const members = rowMembers(text);
  // An empty row is dropped on save, so nothing is wrong with it.
  if (members.length === 0) return null;
  const tooLong = members.find((member) => member.length > SHOP_WORD_LIMITS.memberLength);
  if (tooLong !== undefined) return { kind: 'tooLong', member: tooLong };
  const wordy = members.find((member) => words(member) > SHOP_WORD_LIMITS.phraseWords);
  if (wordy !== undefined) return { kind: 'tooManyWords', member: wordy };
  const distinct = cleanShopWords([members])[0] ?? [];
  if (distinct.length < 2) return { kind: 'tooFew' };
  if (distinct.length > SHOP_WORD_LIMITS.members) return { kind: 'tooManyMembers' };
  return null;
}

export function editorProblems(state: WordsEditorState): WordsProblems {
  const rows = new Map<string, WordsRowProblem>();
  for (const row of state.rows) {
    const problem = rowProblem(row.text);
    if (problem !== null) rows.set(row.key, problem);
  }
  return { rows, tooManyGroups: groupsOf(state).length > SHOP_WORD_LIMITS.groups };
}

export const hasProblems = (problems: WordsProblems): boolean =>
  problems.rows.size > 0 || problems.tooManyGroups;

/** A new empty row at the top, where it is typed into; its key, to focus it. */
export function addRow(state: WordsEditorState): { state: WordsEditorState; key: string } {
  const key = `n${String(state.next)}`;
  return { state: { rows: [{ key, text: '' }, ...state.rows], next: state.next + 1 }, key };
}

export function updateRow(state: WordsEditorState, key: string, text: string): WordsEditorState {
  return { ...state, rows: state.rows.map((row) => (row.key === key ? { ...row, text } : row)) };
}

export function removeRow(state: WordsEditorState, key: string): WordsEditorState {
  return { ...state, rows: state.rows.filter((row) => row.key !== key) };
}

/** The rows that hold `term`, for finding a group among many; all of them for no term. */
export function rowsWith(state: WordsEditorState, term: string): readonly WordsRow[] {
  const key = memberKey(term);
  if (key === '') return state.rows;
  return state.rows.filter((row) => rowMembers(row.text).some((m) => memberKey(m).includes(key)));
}

export interface AlsoFound {
  /** Words the shop vocabulary adds. */
  readonly builtIn: readonly string[];
  /** Words the owner's rows add (as typed, before saving). */
  readonly own: readonly string[];
}

/** The other words a search for `term` also finds, from the vocabulary and the rows as typed. */
export function alsoFinds(term: string, state: WordsEditorState): AlsoFound {
  const key = memberKey(term);
  const seen = new Set<string>([key]);
  const take = (groups: SynonymGroups): string[] => {
    const out: string[] = [];
    for (const group of groups) {
      if (!group.some((member) => memberKey(member) === key)) continue;
      for (const member of group) {
        const k = memberKey(member);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(member);
      }
    }
    return out;
  };
  if (key === '') return { builtIn: [], own: [] };
  const builtIn = take(SHOP_VOCABULARY);
  return { builtIn, own: take(groupsOf(state)) };
}
