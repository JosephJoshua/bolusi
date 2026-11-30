// Editing the owner's search words, the same on the phone and the PC: the rows, their problems, the
// "try a word" check, and saving the whole set. Untouched rows follow a change that syncs in; typed
// rows stay as typed until saved or discarded.
import type { SynonymGroups } from '@bolusi/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useActionRunner, useLiveQuery, type SearchWordsPort } from '../screen-kit/index.js';
import {
  addRow,
  alsoFinds,
  changedFrom,
  editorFrom,
  editorProblems,
  groupsOf,
  hasProblems,
  removeRow,
  rowsWith,
  updateRow,
  type WordsEditorState,
} from './editor.js';

/** The owner's words as saved, kept live; `reload` reads again after a failed read. */
export function useSavedSearchWords(port: SearchWordsPort, reload: number) {
  return useLiveQuery(
    port,
    async (rt) => (await rt.query('searchWords', {})).rows[0]?.groups ?? [],
    `platform.searchWords:${String(reload)}`,
  );
}

/** `onSaved` says the save is done, as a toast in the apps. */
export function useSearchWordsEditor(
  port: SearchWordsPort,
  saved: SynonymGroups,
  onSaved?: () => void,
) {
  const runner = useActionRunner();
  const [base, setBase] = useState(saved);
  const [state, setState] = useState<WordsEditorState>(() => editorFrom(saved));
  const [showProblems, setShowProblems] = useState(false);
  const [term, setTerm] = useState('');
  const [focusKey, setFocusKey] = useState<string | null>(null);

  const dirty = changedFrom(state, base);
  const problems = useMemo(() => editorProblems(state), [state]);

  // A newer saved set (another device, or this save coming back) replaces untouched rows.
  const live = useRef(saved);
  useEffect(() => {
    if (live.current === saved) return;
    live.current = saved;
    if (JSON.stringify(saved) === JSON.stringify(base)) return;
    const untouched = !changedFrom(state, base);
    setBase(saved);
    if (untouched) setState(editorFrom(saved));
    // Only a new read decides; the rows are the ones on screen at that moment.
  }, [saved]);

  const edit = (next: (current: WordsEditorState) => WordsEditorState): void => {
    setState(next);
  };

  return {
    runner,
    rows: rowsWith(state, term),
    total: state.rows.length,
    problems: showProblems ? problems : null,
    /** How many groups the shown problems are on, for the line by the save. */
    toFix: showProblems ? problems.rows.size : 0,
    dirty,
    term,
    setTerm,
    found: alsoFinds(term, state),
    focusKey,
    /** A group's place in the whole list, from 1, for its field's label. */
    numberOf: (key: string): number => state.rows.findIndex((row) => row.key === key) + 1,
    add: (): void => {
      const added = addRow(state);
      // A new row must be seen to be typed into, so the search that could hide it is cleared.
      setTerm('');
      setFocusKey(added.key);
      edit(() => added.state);
    },
    change: (key: string, text: string): void => edit((s) => updateRow(s, key, text)),
    remove: (key: string): void => edit((s) => removeRow(s, key)),
    /** Back to the words as saved. */
    discard: (): void => {
      setShowProblems(false);
      setState(editorFrom(base));
    },
    /** Saves the whole set, or shows what is wrong; nothing changed saves nothing. */
    save: (): void => {
      if (runner.busy || !dirty) return;
      if (hasProblems(problems)) {
        setShowProblems(true);
        return;
      }
      const groups = groupsOf(state);
      void runner
        .run(() => port.run('changeSearchWords', { groups }))
        .then((result) => {
          if (result === undefined) return;
          setBase(groups);
          setState(editorFrom(groups));
          setShowProblems(false);
          onSaved?.();
        });
    },
  };
}

export type SearchWordsEditor = ReturnType<typeof useSearchWordsEditor>;
