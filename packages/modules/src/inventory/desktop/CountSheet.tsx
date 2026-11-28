// The count sheet on the counter PC: every part to count, in the paper's order under its category,
// with a box for what is on the shelf. Blind: it never shows what the store should have. Typing a
// number and Enter saves it and moves to the next box, so a paper sheet types in top to bottom; a
// scanner's code in the search jumps to its part's box.
import { t } from '@bolusi/i18n';
import {
  Banner,
  Chip,
  SearchField,
  Tabs,
  VirtualList,
  controlClass,
  useSelectOnFocus,
  type VirtualListHandle,
} from '@bolusi/ui-web';
import { Check, CircleAlert, LoaderCircle, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { translateFailure } from '@bolusi/i18n';
import { ti } from '../i18n.js';
import { useCountSaver, type CountSaveState } from '../opname/count-saver.js';
import type { OpnameSheetLine } from '../opname/queries.js';
import {
  SHEET_FILTERS,
  countBlocked,
  lineByCode,
  parseCount,
  sheetFilterCount,
  sheetGroups,
  sheetLinesShown,
  type SheetFilter,
} from '../opname/view.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryRuntime } from '../runtime.js';

export interface CountSheetProps {
  readonly opnameId: string;
  readonly lines: readonly OpnameSheetLine[];
  readonly categories: readonly Pick<CategoryRow, 'id' | 'name'>[];
  /** False once the counting has ended: the counts show, the boxes do not. */
  readonly editable: boolean;
  /** Drawn first in the toolbar row, such as the switch to the review. */
  readonly lead?: ReactNode;
  /** Drawn last in the toolbar row, such as the paper sheet's menu. */
  readonly tools?: ReactNode;
  /** The paper sheet being typed in, whose counts are judged as of its printing; null: counted now. */
  readonly sheetId: string | null;
  readonly testId: string;
}

/** A row of the sheet: a category's title, or a part to count. */
type Entry =
  | { readonly kind: 'group'; readonly key: string; readonly title: string }
  | { readonly kind: 'line'; readonly line: OpnameSheetLine; readonly group: string };

// Guesses before a row is measured: a title band, and a part with its code under its name.
const GROUP_PX = 41;
const LINE_PX = 61;

export function CountSheet({
  opnameId,
  lines,
  categories,
  editable,
  lead,
  tools,
  sheetId,
  testId,
}: CountSheetProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const saver = useCountSaver(runtime, opnameId, sheetId);
  const [filter, setFilter] = useState<SheetFilter>('all');
  const [text, setText] = useState('');
  const frameRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<VirtualListHandle>(null);
  const shown = useMemo(() => sheetLinesShown(lines, filter, text), [lines, filter, text]);
  const entries = useMemo((): readonly Entry[] => {
    // Found by search, best first: one run, no category titles in between.
    if (text.trim() !== '') return shown.map((line) => ({ kind: 'line', line, group: '' }));
    return sheetGroups(shown, categories).flatMap((group): Entry[] => [
      { kind: 'group', key: group.key, title: group.title },
      ...group.lines.map((line): Entry => ({ kind: 'line', line, group: group.title })),
    ]);
  }, [shown, categories, text]);

  // A box off screen is not drawn: scroll to it, then focus it once it is.
  const focusBox = (itemId: string): void => {
    const index = entries.findIndex((e) => e.kind === 'line' && e.line.itemId === itemId);
    if (index < 0) return;
    listRef.current?.scrollToIndex(index);
    let tries = 0;
    const attempt = (): void => {
      const box = frameRef.current?.querySelector<HTMLInputElement>(
        `[data-count-item="${CSS.escape(itemId)}"]`,
      );
      if (box !== null && box !== undefined) box.focus();
      else if ((tries += 1) < 10) requestAnimationFrame(attempt);
    };
    attempt();
  };
  const focusAfter = (itemId: string): void => {
    const at = entries.findIndex((e) => e.kind === 'line' && e.line.itemId === itemId);
    const next = entries
      .slice(at + 1)
      .find(
        (e): e is Extract<Entry, { kind: 'line' }> =>
          e.kind === 'line' && !countBlocked(e.line, runtime.userId),
      );
    if (next !== undefined) focusBox(next.line.itemId);
  };

  return (
    <div ref={frameRef} className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 pt-3 @container">
        {lead}
        <SearchField
          value={text}
          onChange={setText}
          placeholder={ti('inventory.opname.sheet.search')}
          label={ti('inventory.opname.sheet.search')}
          clearLabel={ti('inventory.pick.clear')}
          shortcut="/"
          onPick={() => {
            // A scanner types the code and Enter: straight to that part's box.
            const line = lineByCode(lines, text) ?? (shown.length === 1 ? shown[0]! : null);
            if (line !== null) focusBox(line.itemId);
          }}
          className="w-64"
          testId={`${testId}.search`}
        />
        <Tabs<SheetFilter>
          items={SHEET_FILTERS.map((value) => ({
            value,
            label: ti(`inventory.opname.sheet.filter.${value}`),
            count: sheetFilterCount(lines, value),
          }))}
          value={filter}
          onChange={setFilter}
          label={ti('inventory.opname.tab.count')}
          testId={`${testId}.filter`}
        />
        <div className="ml-auto flex items-center gap-4">
          {/* Only where the row has room for it: never a line of its own. */}
          <p className="hidden whitespace-nowrap text-small text-text-muted @[80rem]:block">
            {editable ? ti('inventory.opname.sheet.hint') : ti('inventory.opname.sheet.closed')}
          </p>
          {tools}
        </div>
      </div>
      {saver.errorCode === null ? null : (
        <div className="px-6 pt-3">
          <Banner
            tone="danger"
            message={translateFailure(saver.errorCode)}
            onDismiss={saver.clearError}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      {shown.length === 0 ? (
        <p className="py-8 text-center text-body text-text-muted" data-testid={`${testId}.empty`}>
          {lines.length === 0
            ? ti('inventory.opname.sheet.nothing')
            : ti('inventory.opname.sheet.empty')}
        </p>
      ) : (
        <VirtualList<Entry>
          items={entries}
          getKey={(entry) => (entry.kind === 'group' ? `g:${entry.key}` : entry.line.itemId)}
          estimateSize={(entry) => (entry.kind === 'group' ? GROUP_PX : LINE_PX)}
          handleRef={listRef}
          className="px-6 pb-6"
          stickyTop={(first) => {
            const entry = entries[first];
            // Over a part, its category's title stays in sight; a title row shows itself, and
            // the next one takes over as it arrives.
            return entry?.kind === 'line' &&
              entry.group !== '' &&
              entries[first + 1]?.kind !== 'group' ? (
              <GroupTitle title={entry.group} pinned />
            ) : null;
          }}
          renderItem={(entry) =>
            entry.kind === 'group' ? (
              <GroupTitle title={entry.title} />
            ) : (
              <CountRow
                line={entry.line}
                editable={editable && !countBlocked(entry.line, runtime.userId)}
                state={saver.states.get(entry.line.itemId)}
                onSave={(counted) => saver.save(entry.line.itemId, counted)}
                onNext={() => focusAfter(entry.line.itemId)}
                testId={`${testId}.line.${entry.line.itemId}`}
              />
            )
          }
          testId={`${testId}.list`}
        />
      )}
    </div>
  );
}

function GroupTitle({
  title,
  pinned = false,
}: {
  readonly title: string;
  /** Held over the rows while they scroll: no room above it. */
  readonly pinned?: boolean;
}): React.JSX.Element {
  return (
    <h3
      aria-hidden={pinned || undefined}
      className={`max-w-4xl border-b border-border bg-surface pb-2 text-small font-semibold text-text-muted ${pinned ? 'pt-2' : 'pt-4'}`}
    >
      {title}
    </h3>
  );
}

function CountRow({
  line,
  editable,
  state,
  onSave,
  onNext,
  testId,
}: {
  readonly line: OpnameSheetLine;
  readonly editable: boolean;
  readonly state: CountSaveState | undefined;
  readonly onSave: (counted: number) => Promise<boolean>;
  readonly onNext: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const saved = line.counted === null ? '' : String(line.counted);
  const [typed, setTyped] = useState(saved);
  const select = useSelectOnFocus<HTMLInputElement>({});
  // A count saved elsewhere (another device, a recount) shows here unless this box is mid-edit.
  const editing = useRef(false);
  // The number last sent: Enter saves and moves on, and the blur that follows must not save again.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    sent.current = null;
    if (!editing.current) setTyped(saved);
  }, [saved]);

  const commit = (): void => {
    editing.current = false;
    const counted = parseCount(typed);
    if (counted === null || String(counted) === saved) {
      setTyped(saved);
      return;
    }
    setTyped(String(counted));
    if (String(counted) === sent.current) return;
    sent.current = String(counted);
    void onSave(counted).then((ok) => {
      // A refused save may be tried again with the same number.
      if (!ok) sent.current = null;
    });
  };

  const who =
    line.recount && line.recountFrom !== null
      ? null
      : line.countedByName === null
        ? null
        : ti('inventory.opname.sheet.countedBy', { name: line.countedByName });
  return (
    <div
      className="flex max-w-4xl items-center gap-4 border-b border-border py-2.5"
      data-testid={testId}
    >
      <div className="min-w-0 flex-1">
        <p className="break-words text-body font-semibold text-text">{line.name}</p>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-text-muted">
          {line.code === null ? null : (
            <span className="tabular whitespace-nowrap">{line.code}</span>
          )}
          {who === null ? null : <span>{who}</span>}
          {line.recount ? (
            <Chip label={ti('inventory.opname.sheet.recount')} icon={RotateCcw} tone="warning" />
          ) : null}
          {line.recount && !editable ? <span>{ti('inventory.opname.sheet.notYou')}</span> : null}
        </p>
      </div>
      <span className="flex w-5 justify-center" aria-hidden>
        {state === 'saving' ? (
          <LoaderCircle size={16} className="animate-spin text-text-muted" />
        ) : state === 'saved' ? (
          <Check size={16} className="text-success" />
        ) : state === 'failed' ? (
          <CircleAlert size={16} className="text-danger" />
        ) : null}
      </span>
      {editable ? (
        <div className="w-24 shrink-0">
          <input
            inputMode="numeric"
            aria-label={ti('inventory.opname.sheet.count', { name: line.name })}
            value={typed}
            onChange={(event) => {
              editing.current = true;
              setTyped(event.target.value.replace(/\D/g, ''));
            }}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commit();
                onNext();
              } else if (event.key === 'Escape' && editing.current) {
                event.preventDefault();
                event.stopPropagation();
                editing.current = false;
                setTyped(saved);
              }
            }}
            {...select}
            data-count-item={line.itemId}
            className={`${controlClass(state === 'failed')} tabular h-10 text-right`}
            data-testid={`${testId}.count`}
          />
        </div>
      ) : (
        <span
          className="tabular w-24 shrink-0 text-right text-body text-text"
          data-testid={`${testId}.count`}
        >
          {saved === '' ? '–' : saved}
        </span>
      )}
    </div>
  );
}
