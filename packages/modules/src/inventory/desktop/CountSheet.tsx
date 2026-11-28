// The count sheet on the counter PC: every part to count, in the paper's order under its category,
// with a box for what is on the shelf. Blind: it never shows what the store should have. Typing a
// number and Enter saves it and moves to the next box, so a paper sheet types in top to bottom; a
// scanner's code in the search jumps to its part's box.
import { t } from '@bolusi/i18n';
import { Banner, Chip, SearchField, Tabs, controlClass, useSelectOnFocus } from '@bolusi/ui-web';
import { Check, CircleAlert, LoaderCircle, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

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
  readonly testId: string;
}

export function CountSheet({
  opnameId,
  lines,
  categories,
  editable,
  testId,
}: CountSheetProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const saver = useCountSaver(runtime, opnameId, null);
  const [filter, setFilter] = useState<SheetFilter>('all');
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => sheetLinesShown(lines, filter, text), [lines, filter, text]);
  const groups = useMemo(
    // Found by search, best first: one run, no category headers in between.
    () =>
      text.trim() === ''
        ? sheetGroups(shown, categories)
        : [{ key: 'found', title: '', lines: shown }],
    [shown, categories, text],
  );

  const focusBox = (itemId: string): void =>
    listRef.current
      ?.querySelector<HTMLInputElement>(`[data-count-item="${CSS.escape(itemId)}"]`)
      ?.focus();
  const focusAfter = (itemId: string): void => {
    const boxes = [
      ...(listRef.current?.querySelectorAll<HTMLInputElement>('[data-count-item]') ?? []),
    ];
    const at = boxes.findIndex((box) => box.dataset['countItem'] === itemId);
    boxes[at + 1]?.focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="flex flex-wrap items-end gap-3 px-6 pt-2">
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
          className="w-full max-w-md"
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
        <p className="ml-auto pb-2 text-small text-text-muted">
          {editable ? ti('inventory.opname.sheet.hint') : ti('inventory.opname.sheet.closed')}
        </p>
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
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        {shown.length === 0 ? (
          <p className="py-8 text-center text-body text-text-muted" data-testid={`${testId}.empty`}>
            {lines.length === 0
              ? ti('inventory.opname.sheet.nothing')
              : ti('inventory.opname.sheet.empty')}
          </p>
        ) : (
          groups.map((group) => (
            <section
              key={group.key}
              aria-label={group.title || undefined}
              className="max-w-4xl pt-4"
            >
              {group.title === '' ? null : (
                <h3 className="sticky top-0 z-[1] border-b border-border bg-surface py-2 text-small font-semibold text-text-muted">
                  {group.title}
                </h3>
              )}
              <ul>
                {group.lines.map((line) => (
                  <CountRow
                    key={line.itemId}
                    line={line}
                    editable={editable && !countBlocked(line, runtime.userId)}
                    state={saver.states.get(line.itemId)}
                    onSave={(counted) => saver.save(line.itemId, counted)}
                    onNext={() => focusAfter(line.itemId)}
                    testId={`${testId}.line.${line.itemId}`}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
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
    <li
      className="flex items-center gap-4 border-b border-border py-2.5 last:border-b-0"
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
    </li>
  );
}
