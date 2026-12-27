// The count sheet on the counter PC: every part to count, in the paper's order under its category,
// with a box for what is on the shelf, and one for its Rusak pieces kept apart (left empty, they
// stay uncounted). Blind: it never shows what the store should have. Typing a number and Enter
// saves it and moves to the next part's box, so a paper sheet types in top to bottom, by the row
// numbers printed on it; a scanner's code, in the search or in any count box, jumps to its part's box.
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
import { MAX_TYPED_COUNT } from '../constants.js';
import { ti } from '../i18n.js';
import { isBarcodeText } from '../../screen-kit/limit-text.js';
import { countBoxKey, useCountSaver, type CountSaveState } from '../opname/count-saver.js';
import type { OpnameSheetLine, OpnameSheetPrintRow } from '../opname/queries.js';
import {
  countedByText,
  SHEET_FILTERS,
  countBlocked,
  lineByCode,
  linesPrinted,
  parseCount,
  scannedLine,
  sheetFilterCount,
  sheetEntries,
  sheetLinesShown,
  sheetNumbers,
  shownCount,
  undecidedText,
  type SheetEntry,
  type SheetFilter,
} from '../opname/view.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryRuntime } from '../runtime.js';
import { useScanner } from '../../screen-kit/desktop/scanner.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';

export interface CountSheetProps {
  readonly opnameId: string;
  readonly lines: readonly OpnameSheetLine[];
  readonly categories: readonly Pick<CategoryRow, 'id' | 'name'>[];
  /** False once the counting has ended: the counts show, the boxes do not. */
  readonly editable: boolean;
  /** Drawn last in the toolbar row, such as the paper sheet's menu. */
  readonly tools?: ReactNode;
  /** The paper sheet being typed in, whose counts are judged as of its printing; null: counted now. */
  readonly sheet: OpnameSheetPrintRow | null;
  readonly filter: SheetFilter;
  readonly onFilter: (filter: SheetFilter) => void;
  readonly testId: string;
}

// Guesses before a row is measured: a title band, and a part with its code under its name.
const GROUP_PX = 41;
const LINE_PX = 61;

export function CountSheet({
  opnameId,
  lines: all,
  categories,
  editable,
  tools,
  sheet,
  filter,
  onFilter,
  testId,
}: CountSheetProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const saver = useCountSaver(runtime, opnameId, sheet?.sheetId ?? null);
  const [text, setText] = useState('');
  // What a box refused, said until a count is typed right.
  const [notCount, setNotCount] = useState<string | null>(null);
  // Typing a paper sheet in: only the parts it could list, each by its number on it.
  const printedAt = sheet?.printedAt ?? null;
  const lines = useMemo(
    () => (printedAt === null ? all : linesPrinted(all, printedAt)),
    [all, printedAt],
  );
  const numbers = useMemo(
    () => (printedAt === null ? null : sheetNumbers(all, printedAt)),
    [all, printedAt],
  );
  const linesNow = useRef(all);
  linesNow.current = all;
  const frameRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<VirtualListHandle>(null);
  const synonyms = useShopSynonyms();
  const shown = useMemo(
    () => sheetLinesShown(lines, filter, text, synonyms),
    [lines, filter, text, synonyms],
  );
  const entries = useMemo(
    () => sheetEntries(shown, categories, text.trim() !== ''),
    [shown, categories, text],
  );

  // A box off screen is not drawn: scroll to it, then focus it once it is.
  const focusBox = (itemId: string, align: 'auto' | 'center' = 'auto'): void => {
    const index = entries.findIndex((e) => e.kind === 'line' && e.line.itemId === itemId);
    if (index < 0) return;
    listRef.current?.scrollToIndex(index, align);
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
        (e): e is Extract<SheetEntry, { kind: 'line' }> =>
          e.kind === 'line' && !countBlocked(e.line, runtime.userId),
      );
    if (next !== undefined) focusBox(next.line.itemId);
  };

  // To a part's box, wherever it is: one the search or the filter leaves out is brought back first.
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const jump = (itemId: string): void => {
    if (!shown.some((line) => line.itemId === itemId)) {
      setText('');
      onFilter('all');
    }
    setJumpTo(itemId);
  };
  useEffect(() => {
    if (jumpTo === null) return;
    setJumpTo(null);
    // The part scanned lands mid-list, with its column titles above it.
    focusBox(jumpTo, 'center');
  }, [jumpTo]);

  const searchRef = useRef<HTMLInputElement>(null);
  // Scanned with the cursor in no box, or in the search: straight to that part's box.
  useScanner({
    page: searchRef,
    search: searchRef,
    onScan: (code) => {
      const line = lineByCode(lines, code);
      if (line === null) setText(code);
      else jump(line.itemId);
    },
  });

  return (
    <div ref={frameRef} className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 pt-3 @container">
        <SearchField
          ref={searchRef}
          value={text}
          onChange={setText}
          placeholder={ti('inventory.opname.sheet.search')}
          label={ti('inventory.opname.sheet.search')}
          clearLabel={ti('inventory.pick.clear')}
          shortcut="/"
          onPick={() => {
            // A scanner types the code and Enter: straight to that part's box.
            const line = lineByCode(lines, text) ?? (shown.length === 1 ? shown[0]! : null);
            if (line !== null) jump(line.itemId);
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
          onChange={onFilter}
          label={ti('inventory.opname.tab.count')}
          testId={`${testId}.filter`}
        />
        <div className="ml-auto flex items-center gap-4">
          {/* Only where the row has room for it: never a line of its own. */}
          {editable ? null : (
            <p className="hidden whitespace-nowrap text-small text-text-muted @[56rem]:block">
              {ti('inventory.opname.sheet.closed')}
            </p>
          )}
          {tools}
        </div>
      </div>
      {notCount === null ? null : (
        <div className="px-6 pt-3" data-testid={`${testId}.notCount`}>
          <Banner
            tone="danger"
            message={
              isBarcodeText(notCount)
                ? ti('inventory.count.isBarcode')
                : ti('inventory.opname.sheet.notCount', {
                    text: notCount.trim().slice(0, 20),
                    max: MAX_TYPED_COUNT,
                  })
            }
            onDismiss={() => setNotCount(null)}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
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
        <VirtualList<SheetEntry>
          items={entries}
          getKey={(entry) => (entry.kind === 'group' ? `g:${entry.key}` : entry.line.itemId)}
          estimateSize={(entry) => (entry.kind === 'group' ? GROUP_PX : LINE_PX)}
          handleRef={listRef}
          className="px-6 pb-6"
          stickyTop={(first) => {
            const entry = entries[first];
            // Over a part, its category's title and the box titles stay in sight; a title row
            // shows itself.
            return entry?.kind === 'line' && entry.group !== '' ? (
              <GroupTitle title={entry.group} numbered={numbers !== null} pinned />
            ) : null;
          }}
          renderItem={(entry) =>
            entry.kind === 'group' ? (
              <GroupTitle title={entry.title} numbered={numbers !== null} />
            ) : (
              <CountRow
                line={entry.line}
                editable={editable && !countBlocked(entry.line, runtime.userId)}
                blocked={countBlocked(entry.line, runtime.userId)}
                states={saver.states}
                number={numbers === null ? null : (numbers.get(entry.line.itemId) ?? null)}
                onSave={(counted, rusak) => {
                  setNotCount(null);
                  return saver.save(entry.line.itemId, counted, rusak);
                }}
                scanned={(typed) => scannedLine(lines, typed)?.itemId ?? null}
                onScanned={(itemId) => {
                  setNotCount(null);
                  jump(itemId);
                }}
                onNotCount={setNotCount}
                savedNow={(rusak) => {
                  const now = linesNow.current.find((line) => line.itemId === entry.line.itemId);
                  return now === undefined ? null : shownCount(now, rusak ? 'rusak' : 'stock');
                }}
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
  numbered,
  pinned = false,
}: {
  readonly title: string;
  /** A paper sheet is being typed in: its row numbers stand before the names. */
  readonly numbered: boolean;
  /** Held over the rows while they scroll: no room above it. */
  readonly pinned?: boolean;
}): React.JSX.Element {
  return (
    <div
      aria-hidden={pinned || undefined}
      className={`flex items-end gap-4 border-b border-border bg-surface pb-2 text-small font-semibold text-text-muted ${pinned ? 'pt-2' : 'pt-4'}`}
    >
      {numbered ? (
        <span className="w-8 text-right">{ti('inventory.opname.sheet.col.no')}</span>
      ) : null}
      <h3 className="min-w-0 flex-1 break-words">{title}</h3>
      {/* The count boxes' titles, over them: the state mark's room, then each box. */}
      <span className="w-5" />
      <span className="w-24 text-right">{ti('inventory.opname.sheet.col.count')}</span>
      <span className="w-20 text-right">{ti('inventory.opname.sheet.rusak')}</span>
    </div>
  );
}

function CountRow({
  line,
  editable,
  blocked,
  number,
  states,
  onNext,
  testId,
  ...box
}: BoxActions & {
  readonly line: OpnameSheetLine;
  /** Its row number on the paper sheet being typed in; null while counting directly. */
  readonly number: number | null;
  readonly editable: boolean;
  /** Their count was sent back: someone else counts it. */
  readonly blocked: boolean;
  readonly states: ReadonlyMap<string, CountSaveState>;
  readonly onNext: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const state = states.get(countBoxKey(line.itemId)) ?? states.get(countBoxKey(line.itemId, true));
  const rowRef = useRef<HTMLDivElement>(null);
  const who =
    line.recount && line.recountFrom !== null
      ? null
      : line.countedByName === null
        ? null
        : countedByText(line.countedByName);
  return (
    <div
      ref={rowRef}
      className="flex items-center gap-4 border-b border-border py-2.5"
      data-testid={testId}
    >
      {number === null ? null : (
        <span
          className="tabular w-8 text-right text-body text-text-muted"
          data-testid={`${testId}.no`}
        >
          {number}
        </span>
      )}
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
          {blocked ? <span>{ti('inventory.opname.sheet.notYou')}</span> : null}
        </p>
        {line.undecided === 0 ? null : (
          <p className="text-small text-warning" data-testid={`${testId}.undecided`}>
            {undecidedText(line.undecided)}
          </p>
        )}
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
      <CountBox
        {...box}
        itemId={line.itemId}
        saved={shownCount(line, 'stock')}
        awaited={line.awaits.stock !== null}
        editable={editable}
        failed={states.get(countBoxKey(line.itemId)) === 'failed'}
        label={ti('inventory.opname.sheet.count', { name: line.name })}
        onNext={() => {
          // A recount of a part with Rusak pieces counted takes both numbers.
          const rusak =
            line.awaits.rusak === null
              ? null
              : rowRef.current?.querySelector<HTMLInputElement>('[data-count-rusak]');
          if (rusak === null || rusak === undefined) onNext();
          else rusak.focus();
        }}
        testId={`${testId}.count`}
      />
      {/* Rusak pieces are kept apart: an empty box leaves them uncounted. */}
      <CountBox
        {...box}
        itemId={line.itemId}
        saved={shownCount(line, 'rusak')}
        awaited={line.awaits.rusak !== null}
        editable={editable}
        failed={states.get(countBoxKey(line.itemId, true)) === 'failed'}
        label={ti('inventory.opname.sheet.countRusak', { name: line.name })}
        rusak
        onNext={onNext}
        testId={`${testId}.rusak`}
      />
    </div>
  );
}

interface BoxActions {
  readonly onSave: (counted: number, rusak: boolean) => Promise<boolean>;
  /** The part whose code this is, or null when it was no scan. */
  readonly scanned: (typed: string) => string | null;
  /** A part's code was scanned into the box: go to that part. */
  readonly onScanned: (itemId: string) => void;
  /** What was typed is no count: nothing is saved. */
  readonly onNotCount: (typed: string) => void;
  /** The count the sheet holds now, also once this box is no longer drawn. */
  readonly savedNow: (rusak: boolean) => number | null;
}

/**
 * One count box: typing and Enter (or leaving it, by scrolling it away too) saves; Enter goes on to
 * the next part. What is typed stays as typed: only a whole number is ever saved.
 */
function CountBox({
  itemId,
  saved: savedCount,
  editable,
  failed,
  label,
  awaited,
  rusak = false,
  onSave,
  scanned,
  onScanned,
  onNotCount,
  savedNow,
  onNext,
  testId,
}: BoxActions & {
  readonly itemId: string;
  readonly saved: number | null;
  readonly editable: boolean;
  readonly failed: boolean;
  readonly label: string;
  readonly rusak?: boolean;
  /** It is to be counted again: marked, and empty until it is. */
  readonly awaited: boolean;
  readonly onNext: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const saved = savedCount === null ? '' : String(savedCount);
  const [typed, setTyped] = useState(saved);
  const [wrong, setWrong] = useState(false);
  const select = useSelectOnFocus<HTMLInputElement>({});
  // A count saved elsewhere (another device, a recount) shows here unless this box is mid-edit.
  const editing = useRef(false);
  // The saved count it was typed over.
  const over = useRef<number | null>(null);
  // The number last sent: Enter saves and moves on, and the blur that follows must not save again.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    sent.current = null;
    if (!editing.current) setTyped(saved);
  }, [saved]);

  /** Saves what was typed. False when it is no count, so Enter stays here. */
  const commit = (): boolean => {
    if (!editing.current) return !wrong;
    const counted = parseCount(typed);
    if (scanned(typed) !== null) {
      editing.current = false;
      setTyped(saved);
      setWrong(false);
      return false;
    }
    if (counted === 'invalid') {
      setWrong(true);
      onNotCount(typed);
      return false;
    }
    editing.current = false;
    setWrong(false);
    if (counted === null || String(counted) === saved) {
      setTyped(saved);
      return true;
    }
    setTyped(String(counted));
    if (String(counted) === sent.current) return true;
    sent.current = String(counted);
    void onSave(counted, rusak).then((ok) => {
      // A refused save may be tried again with the same number.
      if (!ok) sent.current = null;
    });
    return true;
  };
  // A row scrolled out of sight is no longer drawn, and its box never blurs: save it as it goes.
  const leaving = useRef(commit);
  leaving.current = () => {
    // Counted by someone else meanwhile, which is also how a row leaves "Belum dihitung": what is
    // half typed never replaces their count.
    if (savedNow(rusak) !== over.current) editing.current = false;
    return commit();
  };
  useEffect(() => () => void leaving.current(), []);

  const width = rusak ? 'w-20' : 'w-24';
  if (!editable) {
    return (
      <span
        className={`tabular ${width} shrink-0 text-right text-body ${rusak ? 'text-text-muted' : 'text-text'}`}
        data-testid={testId}
      >
        {savedCount === null
          ? rusak
            ? ''
            : '–'
          : rusak
            ? ti('inventory.opname.sheet.countedRusak', { count: savedCount })
            : saved}
      </span>
    );
  }
  return (
    <div className={`${width} shrink-0`}>
      <input
        inputMode="numeric"
        aria-label={label}
        title={ti('inventory.opname.sheet.hint')}
        value={typed}
        onChange={(event) => {
          if (!editing.current) over.current = savedCount;
          editing.current = true;
          setWrong(false);
          setTyped(event.target.value);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            const to = editing.current ? scanned(typed) : null;
            if (commit()) onNext();
            else if (to !== null) onScanned(to);
          } else if (event.key === 'Escape' && editing.current) {
            event.preventDefault();
            event.stopPropagation();
            editing.current = false;
            setWrong(false);
            setTyped(saved);
          }
        }}
        {...select}
        {...(rusak ? { 'data-count-rusak': itemId } : { 'data-count-item': itemId })}
        aria-invalid={wrong || undefined}
        className={`${controlClass(failed || wrong)} tabular h-10 text-right ${awaited ? 'bg-warning-bg' : ''}`}
        data-testid={testId}
      />
    </div>
  );
}
