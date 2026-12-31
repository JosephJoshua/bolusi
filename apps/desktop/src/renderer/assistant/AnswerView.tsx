// A Tanya AI answer on the PC (docs/ai.md, "Answering a question"): its words in paragraphs and
// points, and under the line that names it, the chart, records or report they came from.
import { listTitle, otherSourcesLabel, shownList } from '@bolusi/device/models/assistant/answer';
import type {
  AnswerBlock,
  AnswerData,
  AnswerList,
  AnswerNote,
  AnswerRow,
  AnswerSection,
  AnswerSource,
  AnswerSpan,
} from '@bolusi/device/models/assistant/answer';
import { t } from '@bolusi/i18n';
import { useHeldRecords, type HeldRecords } from '@bolusi/modules/screen-kit';
import { screenTitle, screenTrail, type ScreenOpener } from '@bolusi/modules/repair';
import type { ChartSpec } from '@bolusi/schemas';
import { Button } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  TriangleAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { FigureCard } from './FigureCard.js';

const TEST_ID = 'desktop.assistant';

/** What a source card needs from the page around it. */
export interface SourceProps {
  /** Finds and opens the records of a list; without it rows are only read. */
  readonly records: HeldRecords | undefined;
  /** At the end of a figure's title: keeping it on Beranda. */
  readonly figureAction: (key: string, spec: ChartSpec) => React.ReactNode;
  /** Opens a screen of the app the answer is about; no button is drawn for one they may not open. */
  readonly screenOpener: ScreenOpener | undefined;
}

export function AnswerBlocks({
  blocks,
  writing = false,
  ...source
}: SourceProps & {
  readonly blocks: readonly AnswerBlock[];
  /** Still being written: a mark stands at the end of the words. */
  readonly writing?: boolean;
}): React.JSX.Element {
  return (
    <>
      {blocks.map((block, index) => {
        const caret = writing && index === blocks.length - 1;
        switch (block.kind) {
          case 'text':
            return (
              <p key={block.key} className="whitespace-pre-wrap text-body text-text">
                <Words spans={block.spans} caret={caret} />
              </p>
            );
          case 'points': {
            const Points = block.start !== null ? 'ol' : 'ul';
            return (
              <Points
                key={block.key}
                {...(block.start === null ? {} : { start: block.start })}
                className={`flex ${block.start !== null ? 'list-decimal' : 'list-disc'} flex-col gap-1.5 pl-5 text-body text-text marker:text-primary`}
              >
                {block.points.map((spans, i) => (
                  <li key={i} className="pl-1">
                    <Words spans={spans} caret={caret && i === block.points.length - 1} />
                  </li>
                ))}
              </Points>
            );
          }
          case 'source':
            return <SourceCard key={block.key} source={block.source} {...source} />;
        }
      })}
    </>
  );
}

function Words({
  spans,
  caret,
}: {
  readonly spans: readonly AnswerSpan[];
  readonly caret: boolean;
}): React.JSX.Element {
  return (
    <>
      {spans.map((span, i) =>
        span.bold ? (
          <strong key={i} className="font-semibold">
            {span.text}
          </strong>
        ) : (
          span.text
        ),
      )}
      {caret ? (
        <span
          className="ml-px inline-block h-[1.1em] w-0.5 translate-y-[0.2em] animate-pulse rounded-full bg-primary"
          aria-hidden
        />
      ) : null}
    </>
  );
}

/**
 * The line under an answer: its thumbs, and at the end the sources it does not name, folded, so
 * each number can still be checked.
 */
export function AnswerFoot({
  sources,
  rating,
  ...props
}: SourceProps & {
  readonly sources: readonly AnswerData[];
  readonly rating: React.ReactNode;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  const Glyph = open ? ChevronUp : ChevronDown;
  if (sources.length === 0) return rating === null ? null : <>{rating}</>;
  return (
    <>
      <div className="flex items-center justify-between gap-4">
        {rating ?? <span />}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-mr-2 flex items-center gap-1.5 rounded-md px-2 py-1 text-small text-text-muted hover:bg-surface-alt hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          data-testid={`${TEST_ID}.otherSources`}
        >
          {otherSourcesLabel(sources)}
          <Glyph size={14} aria-hidden />
        </button>
      </div>
      {open
        ? sources.map((source) => <SourceCard key={source.ref} source={source} {...props} />)
        : null}
    </>
  );
}

/** The person's word on a finding of the weekly check, and at the end of its line what it was found in. */
export function FindingRecords({
  sources,
  records,
  verdicts,
}: {
  readonly sources: readonly AnswerData[];
  readonly records: HeldRecords | undefined;
  readonly verdicts: React.ReactNode;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex items-center justify-between gap-4">
        {verdicts}
        <Button
          variant="text"
          edge="end"
          label={t(`auth.assistant.summary.week.${open ? 'hide' : 'records'}`)}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          data-testid={`${TEST_ID}.findingRecords`}
        />
      </div>
      {open
        ? sources.map((source) => (
            <SourceCard
              key={source.ref}
              source={source}
              records={records}
              figureAction={() => null}
              screenOpener={undefined}
            />
          ))
        : null}
    </>
  );
}

function SourceCard({
  source,
  records,
  figureAction,
  screenOpener,
}: SourceProps & { readonly source: AnswerSource }): React.JSX.Element | null {
  if (source.kind === 'screen') {
    const { screen } = source;
    const open = screenOpener?.(screen);
    const trail = screenTrail(screen, 'pc');
    return open === undefined ? null : (
      <button
        type="button"
        onClick={open}
        className="flex w-full animate-rise-in items-center gap-3 rounded-md border border-border bg-surface px-4 py-3 text-left hover:border-primary active:bg-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:animate-none"
        data-testid={`${TEST_ID}.open.${screen}`}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-medium text-primary">
            {t('auth.assistant.openScreen', { name: screenTitle(screen, 'pc') })}
          </span>
          {trail.length === 1 ? null : (
            <span className="text-small text-text-muted">{trail.join(' \u203A ')}</span>
          )}
        </span>
        <ChevronRight size={20} className="shrink-0 text-primary" aria-hidden />
      </button>
    );
  }
  return (
    <div className="animate-rise-in motion-reduce:animate-none">
      {source.kind === 'figure' ? (
        <FigureCard
          figure={source.figure}
          action={figureAction(source.figure.key, source.figure.spec)}
        />
      ) : (
        <ListCard list={source.list} records={records} />
      )}
    </div>
  );
}

/** Records or a report as a card: the first few rows, the rest behind "Lihat semua". */
function ListCard({
  list,
  records,
}: {
  readonly list: AnswerList;
  readonly records: HeldRecords | undefined;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const shown = useMemo(() => shownList(list, open), [list, open]);
  const named = useMemo(
    () => shown.sections.flatMap((section) => section.rows.map((row) => row.record)),
    [shown],
  );
  const pressOf = useHeldRecords(records, named);
  const openMessage = records?.openMessage;
  const Glyph = open ? ChevronUp : ChevronDown;
  return (
    <section
      className="flex flex-col overflow-hidden rounded-md border border-border bg-surface pb-1"
      data-testid={`${TEST_ID}.list`}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 pb-1 pt-3">
        <h3 className="text-body font-semibold text-text">{listTitle(list)}</h3>
        {list.meta === '' ? null : <p className="text-small text-text-muted">{list.meta}</p>}
      </header>
      {shown.sections.map((section) => (
        <Section
          key={section.key}
          section={section}
          pressOf={({ record, message }) =>
            message === undefined || openMessage === undefined
              ? pressOf(record)
              : () => openMessage(message)
          }
        />
      ))}
      {open && list.cut !== null ? (
        <p className="px-4 py-2 text-small text-text-muted">{list.cut}</p>
      ) : null}
      {shown.all === null ? null : (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-mb-1 flex w-full items-center justify-between gap-3 border-t border-border px-4 py-2 text-body font-medium text-primary hover:bg-surface-alt hover:text-primary-pressed focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
          data-testid={`${TEST_ID}.listMore`}
        >
          {open
            ? t('auth.assistant.list.less')
            : t('auth.assistant.list.all', { count: shown.all })}
          <Glyph size={16} aria-hidden />
        </button>
      )}
    </section>
  );
}

function Section({
  section,
  pressOf,
}: {
  readonly section: AnswerSection;
  /** What opens a row; undefined where it does not. */
  readonly pressOf: (row: AnswerRow) => (() => void) | undefined;
}): React.JSX.Element {
  const opens = section.rows.map((row) => pressOf(row));
  // Not every row may open (another store's does not): those that do are marked, and the others
  // keep the mark's room, so every amount ends on one line.
  const marked = opens.some((open) => open !== undefined);
  return (
    <div>
      {section.title === null ? null : (
        <h4 className="px-4 pt-3 text-small font-semibold text-text-muted">{section.title}</h4>
      )}
      <ul className="divide-y divide-border">
        {section.rows.map((row, i) => (
          <Row key={row.key} row={row} onOpen={opens[i]} marked={marked} />
        ))}
        {section.total === null ? null : <Row row={section.total} total />}
      </ul>
    </div>
  );
}

const TONE = {
  plain: 'text-text',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
} as const;

function Note({ note }: { readonly note: AnswerNote }): React.JSX.Element {
  const Trend = note.trend === undefined ? null : note.trend === 'up' ? ArrowUp : ArrowDown;
  return (
    <span className={clsx('inline-flex items-center gap-1 font-medium', TONE[note.tone])}>
      {Trend === null ? null : <Trend size={14} aria-hidden className="shrink-0" />}
      {note.tone === 'danger' ? <TriangleAlert size={14} aria-hidden className="shrink-0" /> : null}
      {note.tone === 'success' && Trend === null ? (
        <Check size={14} aria-hidden className="shrink-0" />
      ) : null}
      {note.text}
    </span>
  );
}

function Row({
  row,
  onOpen,
  marked = false,
  total = false,
}: {
  readonly row: AnswerRow;
  readonly onOpen?: (() => void) | undefined;
  readonly marked?: boolean;
  readonly total?: boolean;
}): React.JSX.Element {
  const body = (
    <>
      <span className="flex items-baseline gap-4">
        <span className={clsx('min-w-0 flex-1 break-words text-body font-semibold text-text')}>
          {row.title}
        </span>
        {row.value === null ? null : (
          <span className="tabular whitespace-nowrap text-body font-semibold text-text">
            {row.value}
          </span>
        )}
        {marked ? (
          <ChevronRight
            size={16}
            aria-hidden
            className={clsx(
              '-ml-2 shrink-0 self-center text-primary',
              onOpen === undefined && 'invisible',
            )}
          />
        ) : null}
      </span>
      {row.notes.length === 0 ? null : (
        <span className="flex flex-wrap gap-x-4 text-small">
          {row.notes.map((note) => (
            <Note key={note.text} note={note} />
          ))}
        </span>
      )}
      {row.details.map((detail) => (
        <span key={detail} className="text-small text-text-muted">
          {detail}
        </span>
      ))}
      {row.words === undefined ? null : (
        <span
          className="pt-0.5 text-body break-words whitespace-pre-line text-text"
          data-testid={`${TEST_ID}.listWords`}
        >
          {row.words}
        </span>
      )}
      {row.seen === undefined ? null : (
        <span className="text-small text-text-muted">{row.seen}</span>
      )}
      {row.figures.length === 0 ? null : (
        // Each figure under its own name, in columns that line up from row to row.
        <span className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-2 pt-0.5">
          {row.figures.map((figure) => (
            <span key={figure.label} className="flex flex-col">
              <span className="text-small text-text-muted">{figure.label}</span>
              <span
                className={clsx(
                  'tabular text-body text-text',
                  total ? 'font-semibold' : 'font-medium',
                )}
              >
                {figure.value}
              </span>
              {figure.change === null ? null : (
                <span
                  className={clsx(
                    'text-small',
                    figure.bad ? 'font-semibold text-warning' : 'text-text-muted',
                  )}
                >
                  {figure.change}
                </span>
              )}
            </span>
          ))}
        </span>
      )}
    </>
  );
  if (onOpen === undefined) {
    return (
      <li className="flex flex-col gap-0.5 px-4 py-2" data-testid={`${TEST_ID}.listRow`}>
        {body}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full flex-col gap-0.5 px-4 py-2 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        data-testid={`${TEST_ID}.listOpen`}
      >
        {body}
      </button>
    </li>
  );
}
