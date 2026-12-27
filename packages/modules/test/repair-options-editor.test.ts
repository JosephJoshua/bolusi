// The owner's list editor as pure state: what a row saves as, which problems it shows where, and
// that saving an untouched list sends nothing.
import { describe, expect, test } from 'vitest';

import {
  DEFAULT_INTAKE_OPTIONS,
  NOTHING_HIDDEN,
  type IntakeOption,
  type IntakeOptionSettings,
} from '../src/repair/intake-options.js';
import {
  addRow,
  changedHidden,
  changedItems,
  editorFor,
  editorProblems,
  moveRow,
  rebaseRows,
  removeRow,
  updateRow,
  type BuiltInName,
} from '../src/repair/options-editor.js';

const NAMES: Record<string, string> = { screen: 'Layar', touch: 'Sentuhan', front: 'Depan' };
const builtInName: BuiltInName = (o) => (o.label === null ? (NAMES[o.id] ?? null) : null);
const nameOf = (o: IntakeOption) => o.label ?? NAMES[o.id] ?? o.id;

const settings: IntakeOptionSettings = {
  lists: {
    ...DEFAULT_INTAKE_OPTIONS,
    checks: [
      { id: 'screen', label: null },
      { id: 'touch', label: null },
    ],
  },
  hidden: { ...NOTHING_HIDDEN, checks: ['touch'] },
};

describe('the list editor', () => {
  test('rows start as the saved list with built-in names and this store’s hiding', () => {
    const state = editorFor('checks', settings, builtInName);
    expect(state.rows).toStrictEqual([
      {
        key: 'screen',
        id: 'screen',
        text: 'Layar',
        hidden: false,
        warranty: '',
        needsVideo: false,
        grades: [],
      },
      {
        key: 'touch',
        id: 'touch',
        text: 'Sentuhan',
        hidden: true,
        warranty: '',
        needsVideo: false,
        grades: [],
      },
    ]);
    expect(changedItems(state, settings.lists.checks, builtInName)).toBeNull();
    expect(changedHidden(state, settings.hidden.checks)).toBeNull();
  });

  test('a built-in keeps a null label until renamed; added rows save with no id', () => {
    let state = editorFor('checks', settings, builtInName);
    state = updateRow(state, 'touch', { text: 'Layar sentuh' });
    const added = addRow(state);
    state = updateRow(added.state, added.key, { text: 'Face ID' });
    expect(changedItems(state, settings.lists.checks, builtInName)).toStrictEqual([
      { id: 'screen', label: null },
      { id: 'touch', label: 'Layar sentuh' },
      { id: null, label: 'Face ID' },
    ]);
  });

  test('moving and removing rows changes the saved order', () => {
    let state = editorFor('checks', settings, builtInName);
    expect(moveRow(state, 0, -1)).toBe(state);
    expect(moveRow(state, 1, 2)).toBe(state);
    state = moveRow(state, 0, 1);
    expect(state.rows.map((r) => r.id)).toStrictEqual(['touch', 'screen']);
    state = removeRow(state, 'touch');
    expect(changedItems(state, settings.lists.checks, builtInName)).toStrictEqual([
      { id: 'screen', label: null },
    ]);
  });

  test('problems point at the row to fix: empty, too long, and the later duplicate', () => {
    let state = editorFor('checks', settings, builtInName);
    const one = addRow(state);
    const two = addRow(one.state);
    const three = addRow(two.state);
    state = updateRow(three.state, one.key, { text: '' });
    state = updateRow(state, two.key, { text: 'x'.repeat(61) });
    state = updateRow(state, three.key, { text: ' layar ' });
    const problems = editorProblems(state, builtInName, nameOf);
    expect([...problems.rows]).toStrictEqual([
      [one.key, 'emptyLabel'],
      [two.key, 'labelTooLong'],
      [three.key, 'duplicate'],
    ]);
  });

  test('ready-by rows are days or “unknown”, saved soonest first', () => {
    let state = editorFor('readyBy', { ...settings }, builtInName);
    const seven = addRow(state);
    state = updateRow(seven.state, seven.key, { text: '7' });
    const bad = addRow(state);
    state = updateRow(bad.state, bad.key, { text: 'besok' });
    expect(editorProblems(state, builtInName, nameOf).rows.get(bad.key)).toBe('badReadyBy');

    state = removeRow(state, bad.key);
    state = moveRow(state, state.rows.length - 1, 0);
    expect(
      changedItems(state, settings.lists.readyBy, builtInName)?.map((i) => i.id),
    ).toStrictEqual(['0', '1', '3', '7', 'unknown']);
  });

  test('hiding every saved item of a must-have list is a list problem', () => {
    let state = editorFor('photoAngles', settings, builtInName);
    for (const row of state.rows) state = updateRow(state, row.key, { hidden: true });
    expect(editorProblems(state, builtInName, nameOf).list).toContain('hidesAll');
    expect(changedHidden(state, [])).toStrictEqual(state.rows.map((r) => r.id));

    state = removeRow(state, state.rows[0]!.key);
    for (const row of state.rows) state = removeRow(state, row.key);
    expect(editorProblems(state, builtInName, nameOf).list).toStrictEqual(['empty']);
  });

  test('another device’s save joins the rows being edited, and saving keeps both', () => {
    const before = editorFor('checks', settings, builtInName);
    const added = addRow(updateRow(before, 'touch', { text: 'Layar sentuh' }));
    const state = updateRow(added.state, added.key, { text: 'Dari B' });
    const theirs: IntakeOptionSettings = {
      lists: {
        ...settings.lists,
        checks: [
          { id: 'opt-a', label: 'Dari A' },
          { id: 'screen', label: 'Layar depan' },
          { id: 'touch', label: null },
        ],
      },
      hidden: { ...NOTHING_HIDDEN, checks: [] },
    };
    const rebased = rebaseRows(state, before, editorFor('checks', theirs, builtInName));
    expect(changedItems(rebased, theirs.lists.checks, builtInName)).toStrictEqual([
      { id: 'opt-a', label: 'Dari A' },
      { id: 'screen', label: 'Layar depan' },
      { id: 'touch', label: 'Layar sentuh' },
      { id: null, label: 'Dari B' },
    ]);
    expect(changedHidden(rebased, [])).toBeNull();
  });

  test('an order made here stays, and an item removed on either side stays removed', () => {
    const three: IntakeOptionSettings = {
      ...settings,
      lists: {
        ...settings.lists,
        checks: [...settings.lists.checks, { id: 'front', label: null }],
      },
    };
    const before = editorFor('checks', three, builtInName);
    const moved = removeRow(moveRow(before, 0, 1), 'front');
    const theirs: IntakeOptionSettings = {
      ...three,
      lists: {
        ...three.lists,
        checks: [...three.lists.checks, { id: 'opt-a', label: 'Dari A' }],
      },
    };
    const after = editorFor('checks', theirs, builtInName);
    expect(rebaseRows(moved, before, after).rows.map((row) => row.key)).toStrictEqual([
      'touch',
      'screen',
      'opt-a',
    ]);
    const gone = editorFor('checks', settings, builtInName);
    expect(rebaseRows(before, before, gone).rows.map((row) => row.key)).toStrictEqual([
      'screen',
      'touch',
    ]);
  });
});
