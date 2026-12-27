// Kata pencarian on the PC: the main owner's own words that count as the same when searching, one
// group per row, with a field to try a word (what else it finds) that also finds a group among
// many. The rules and the save are the shared form's (../form.tsx), as on the phone.
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  IconButton,
  SearchField,
  SettingsPanel,
  StatePanel,
  TextArea,
  Tooltip,
} from '@bolusi/ui-web';
import type { SynonymGroups } from '@bolusi/core';
import { Plus, SearchX, Trash2, WholeWord } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { FormFooter, SaveBar } from '../../repair/desktop/Settings.js';
import { useRepairRuntime } from '../../repair/runtime.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { wordsProblemText } from '../copy.js';
import { useSavedSearchWords, useSearchWordsEditor, type SearchWordsEditor } from '../form.js';

const TEST_ID = 'desktop.settings.searchWords';

export function SearchWordsSettings({
  onDirtyChange,
}: {
  readonly onDirtyChange: (dirty: boolean) => void;
}): React.JSX.Element {
  const port = useRepairRuntime().searchWords;
  const [reload, setReload] = useState(0);
  const saved = useSavedSearchWords(port, reload);
  return (
    <SettingsPanel
      title={t('platform.searchWords.title')}
      lead={t('platform.searchWords.lead')}
      testId={TEST_ID}
    >
      <QueryPanel query={saved} onRetry={() => setReload((n) => n + 1)}>
        {(groups) => <WordsForm saved={groups} onDirtyChange={onDirtyChange} />}
      </QueryPanel>
    </SettingsPanel>
  );
}

function WordsForm({
  saved,
  onDirtyChange,
}: {
  readonly saved: SynonymGroups;
  readonly onDirtyChange: (dirty: boolean) => void;
}): React.JSX.Element {
  const { note, say } = useDoneNote();
  const editor = useSearchWordsEditor(useRepairRuntime().searchWords, saved, () =>
    say(t('platform.searchWords.saved')),
  );
  const { runner, dirty } = editor;
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  useEffect(() => report.current(dirty), [dirty]);
  useEffect(() => () => report.current(false), []);

  return (
    <div className="flex flex-1 flex-col gap-4">
      <div className="flex max-w-[960px] flex-col gap-3">
        <SearchField
          value={editor.term}
          onChange={editor.setTerm}
          placeholder={t('platform.searchWords.tryHint')}
          label={t('platform.searchWords.try')}
          clearLabel={t('core.table.clearSearch')}
          shortcut="/"
          className="w-full max-w-[420px]"
          testId={`${TEST_ID}.try`}
        />
        <Found editor={editor} />
      </div>
      {editor.problems?.tooManyGroups === true ? (
        <Banner tone="danger" message={t('platform.searchWords.problem.tooManyGroups')} />
      ) : null}
      <Rows editor={editor} />
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
      <FormFooter>
        <SaveBar
          dirty={dirty}
          busy={runner.busy}
          saved={note}
          problem={
            editor.toFix > 0 ? t('platform.searchWords.toFix', { count: editor.toFix }) : null
          }
          onSave={editor.save}
          onDiscard={editor.discard}
          saveLabel={t('core.action.save')}
          testId={TEST_ID}
        />
      </FormFooter>
    </div>
  );
}

/** What the tried word also finds, built in and from the rows as typed. */
function Found({ editor }: { readonly editor: SearchWordsEditor }): React.JSX.Element | null {
  const term = editor.term.trim();
  if (term === '') return null;
  const { builtIn, own } = editor.found;
  return (
    <div
      role="status"
      className="flex flex-col gap-1 rounded-md bg-surface-alt px-4 py-3 text-body text-text"
      data-testid={`${TEST_ID}.found`}
    >
      {builtIn.length === 0 && own.length === 0 ? (
        <p>{t('platform.searchWords.nothingElse', { term })}</p>
      ) : (
        <>
          <p className="text-small text-text-muted">
            {t('platform.searchWords.foundLead', { term })}
          </p>
          {builtIn.length === 0 ? null : (
            <p>{t('platform.searchWords.alsoBuiltIn', { words: builtIn.join(', ') })}</p>
          )}
          {own.length === 0 ? null : (
            <p>{t('platform.searchWords.alsoOwn', { words: own.join(', ') })}</p>
          )}
        </>
      )}
    </div>
  );
}

function Rows({ editor }: { readonly editor: SearchWordsEditor }): React.JSX.Element {
  return (
    <section
      className="flex max-w-[960px] flex-col gap-3"
      aria-label={t('platform.searchWords.groups')}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-heading font-semibold text-text" data-testid={`${TEST_ID}.count`}>
          {groupsTitle(editor)}
        </h2>
        <Button
          label={t('platform.searchWords.add')}
          icon={Plus}
          variant="secondary"
          onClick={editor.add}
          data-testid={`${TEST_ID}.add`}
        />
      </div>
      <RowList editor={editor} />
    </section>
  );
}

/** The list's title: what it holds, and how many a search shows of them. */
function groupsTitle(editor: SearchWordsEditor): string {
  if (editor.total === 0) return t('platform.searchWords.groups');
  return editor.rows.length === editor.total
    ? t('platform.searchWords.count', { count: editor.total })
    : t('platform.searchWords.countOf', { shown: editor.rows.length, count: editor.total });
}

function RowList({ editor }: { readonly editor: SearchWordsEditor }): React.JSX.Element {
  if (editor.total === 0) {
    return (
      <StatePanel
        icon={WholeWord}
        title={t('platform.searchWords.empty')}
        hint={t('platform.searchWords.emptyHint')}
        testId={`${TEST_ID}.empty`}
      />
    );
  }
  if (editor.rows.length === 0) {
    return (
      <StatePanel
        icon={SearchX}
        title={t('platform.searchWords.noMatch', { term: editor.term.trim() })}
        testId={`${TEST_ID}.noMatch`}
      />
    );
  }
  return (
    <ul className="flex flex-col gap-3" data-testid={`${TEST_ID}.rows`}>
      {editor.rows.map((row) => {
        const problem = editor.problems?.rows.get(row.key);
        return (
          <li key={row.key} className="flex items-start gap-2">
            <TextArea
              label={t('platform.searchWords.field', { n: editor.numberOf(row.key) })}
              className="min-w-0 flex-1 [&>div:first-child]:sr-only"
              rows={1}
              value={row.text}
              placeholder={t('platform.searchWords.placeholder')}
              onChange={(event) => editor.change(row.key, event.target.value)}
              // One group per field, its words apart by commas: Enter ends a word, not the line.
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                const field = event.currentTarget;
                if (/(^|[,;])\s*$/.test(field.value.slice(0, field.selectionStart))) return;
                field.setRangeText(', ', field.selectionStart, field.selectionEnd, 'end');
                editor.change(row.key, field.value);
              }}
              style={{ fieldSizing: 'content', resize: 'none' } as CSSProperties}
              autoFocus={editor.focusKey === row.key}
              error={problem === undefined ? undefined : wordsProblemText(problem)}
              data-testid={`${TEST_ID}.row.${row.key}`}
            />
            <Tooltip label={t('platform.searchWords.remove')}>
              <IconButton
                icon={Trash2}
                label={t('platform.searchWords.remove')}
                onClick={() => editor.remove(row.key)}
                data-testid={`${TEST_ID}.row.${row.key}.remove`}
              />
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}
