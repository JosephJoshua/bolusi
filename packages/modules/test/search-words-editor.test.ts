import { describe, expect, test } from 'vitest';

import {
  addRow,
  alsoFinds,
  changedFrom,
  editorFrom,
  editorProblems,
  groupsOf,
  rebaseWords,
  removeRow,
  rowsWith,
  updateRow,
} from '../src/search-words/editor.js';

describe('the search-words editor', () => {
  test('saves each row as a cleaned group and drops empty rows', () => {
    let state = editorFrom([['aki', 'baterai']]);
    const added = addRow(state);
    state = updateRow(added.state, added.key, ' batre ,  Batre, bt  ');
    const empty = addRow(state);
    state = empty.state;
    expect(groupsOf(state)).toEqual([
      ['batre', 'bt'],
      ['aki', 'baterai'],
    ]);
    expect(changedFrom(state, [['aki', 'baterai']])).toBe(true);
    expect(changedFrom(editorFrom([['aki', 'baterai']]), [['aki', 'baterai']])).toBe(false);
  });

  test('a typed row that cannot be saved yet still counts as a change, so the save explains it', () => {
    const added = addRow(editorFrom([]));
    expect(changedFrom(added.state, [])).toBe(false);
    const typed = updateRow(added.state, added.key, 'lcd');
    expect(groupsOf(typed)).toEqual([]);
    expect(changedFrom(typed, [])).toBe(true);
  });

  test('names what is wrong with a row, and nothing for an empty one', () => {
    const state = {
      rows: [
        { key: 'a', text: 'aki' },
        { key: 'b', text: 'aki, aki' },
        { key: 'c', text: 'lcd, layar sentuh rusak' },
        { key: 'd', text: `lcd, ${'x'.repeat(41)}` },
        { key: 'e', text: '  ' },
        { key: 'f', text: 'lcd, layar' },
      ],
      next: 6,
    };
    const problems = editorProblems(state);
    expect(problems.rows.get('a')).toEqual({ kind: 'tooFew' });
    expect(problems.rows.get('b')).toEqual({ kind: 'tooFew' });
    expect(problems.rows.get('c')).toEqual({ kind: 'tooManyWords', member: 'layar sentuh rusak' });
    expect(problems.rows.get('d')?.kind).toBe('tooLong');
    expect(problems.rows.has('e')).toBe(false);
    expect(problems.rows.has('f')).toBe(false);
    expect(problems.tooManyGroups).toBe(false);
  });

  test('a tried word shows what else it finds, built in and from the rows as typed', () => {
    const state = editorFrom([['batre', 'aki']]);
    const found = alsoFinds('Batre', state);
    expect(found.builtIn).toContain('baterai');
    expect(found.own).toEqual(['aki']);
    expect(alsoFinds('', state)).toEqual({ builtIn: [], own: [] });
  });

  test('a tried word also finds the rows that hold it', () => {
    const state = editorFrom([
      ['aki', 'baterai'],
      ['lcd', 'layar'],
    ]);
    expect(rowsWith(state, 'lay').map((row) => row.text)).toEqual(['lcd, layar']);
    expect(rowsWith(state, '')).toHaveLength(2);
  });
});

describe('the words when another device saves meanwhile', () => {
  const AKI = ['aki', 'baterai'];
  const LCD = ['lcd', 'layar'];
  const CAS = ['cas', 'charger'];

  test('a group added there joins the row being typed, which keeps its place', () => {
    const added = addRow(editorFrom([AKI]));
    const typed = updateRow(added.state, added.key, 'hp, ponsel');
    const next = rebaseWords(typed, [AKI], [CAS, AKI]);
    expect(groupsOf(next)).toEqual([['hp', 'ponsel'], CAS, AKI]);
    expect(next.rows[0]!.key).toBe(added.key);
    expect(new Set(next.rows.map((row) => row.key)).size).toBe(3);
  });

  test('edits and removals here stay, and a group removed there goes unless edited here', () => {
    const start = editorFrom([AKI, LCD, CAS]);
    const edited = updateRow(start, start.rows[0]!.key, 'aki, baterai, batre');
    const mine = removeRow(edited, start.rows[1]!.key);
    expect(groupsOf(rebaseWords(mine, [AKI, LCD, CAS], [AKI, LCD]))).toEqual([
      ['aki', 'baterai', 'batre'],
    ]);
    expect(groupsOf(rebaseWords(mine, [AKI, LCD, CAS], [CAS]))).toEqual([
      ['aki', 'baterai', 'batre'],
      CAS,
    ]);
  });

  test('untouched rows become the saved ones', () => {
    const next = rebaseWords(editorFrom([AKI, LCD]), [AKI, LCD], [CAS, LCD]);
    expect(changedFrom(next, [CAS, LCD])).toBe(false);
  });
});
