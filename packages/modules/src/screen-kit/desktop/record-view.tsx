// A record's page as the PC draws it in the pane beside its list (screen-kit/record-page.ts): the
// header with whose it is, where it stands and its moves, then its facts, its lists with their
// sums, who recorded it, and its final moves apart at the end.
import { formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  Fact,
  FactGrid,
  IconButton,
  Menu,
  RecordNumber,
  Section,
  StatePanel,
  Timeline,
} from '@bolusi/ui-web';
import { Ellipsis, SearchX, Send, X } from 'lucide-react';
import type { ReactNode } from 'react';

import type { ActionRunner } from '../action.js';
import type { QueryState } from '../live.js';
import type {
  RecordAction,
  RecordBlock,
  RecordPage,
  RecordRow,
  RecordTotal,
} from '../record-page.js';
import { useRecordMove } from '../use-record-move.js';
import { CHIP_ICON } from './chip-icon.js';
import { ActionError, QueryPanel } from './index.js';

export interface RecordPaneProps<Move> {
  /** What kind of record it is, read out until its number is here. */
  readonly title: string;
  /** The record's read, and its page once it is here; a record that is gone has none. */
  readonly query: QueryState<unknown>;
  readonly page: RecordPage<Move> | undefined;
  readonly onRetry: () => void;
  readonly onMove: (move: Move) => void;
  readonly onClose: () => void;
  readonly closeLabel: string;
  /** Runs the moves made on the page itself. */
  readonly runner?: ActionRunner;
  /** What a finished move left to say, above the page. */
  readonly notice: { readonly text: string; readonly tone: 'success' | 'danger' } | null;
  readonly onClearNotice: () => void;
  /** The dialog a move opened. */
  readonly children?: ReactNode;
  readonly testId: string;
}

export function RecordPane<Move>({
  title,
  query,
  page,
  onRetry,
  onMove,
  onClose,
  closeLabel,
  runner,
  notice,
  onClearNotice,
  children,
  testId,
}: RecordPaneProps<Move>): React.JSX.Element {
  const move = useRecordMove(page, onMove);
  return (
    <section
      aria-label={page?.number ?? title}
      data-testid={testId}
      // Focusable so Enter on the list can move the keyboard here.
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <QueryPanel query={query} onRetry={onRetry}>
        {() =>
          page === undefined ? (
            <StatePanel
              icon={SearchX}
              title={t('core.notYetHere.title')}
              hint={t('core.notYetHere.hint')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId={`${testId}.missing`}
            />
          ) : (
            <RecordView
              page={page}
              onMove={move}
              onClose={onClose}
              closeLabel={closeLabel}
              busy={runner?.busy === true}
              notice={
                runner !== undefined && runner.errorCode !== null ? (
                  <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
                ) : notice === null ? null : (
                  <Banner
                    tone={notice.tone}
                    message={notice.text}
                    onDismiss={onClearNotice}
                    dismissLabel={t('core.action.close')}
                  />
                )
              }
              testId={testId}
            />
          )
        }
      </QueryPanel>
      {children}
    </section>
  );
}

interface MoveButtonProps<Move> {
  readonly action: RecordAction<Move>;
  readonly onMove: (move: Move) => void;
  readonly busy: boolean;
  readonly testId: string;
}

/** A move among the page's own words: a list's, a row's, or a final one. */
function MoveLink<Move>({
  action,
  onMove,
  busy,
  edge = false,
  testId,
}: MoveButtonProps<Move> & {
  /** Small, its words on the right edge of the column. */
  readonly edge?: boolean;
}): React.JSX.Element {
  return (
    <Button
      label={action.label}
      {...(action.spoken === undefined ? {} : { 'aria-label': action.spoken })}
      variant={action.danger === true ? 'dangerText' : 'text'}
      {...(edge ? { size: 'sm' as const, edge: 'end' as const, className: '-my-1' } : {})}
      onClick={() => onMove(action.move)}
      disabled={busy}
      data-testid={`${testId}.${action.id}`}
    />
  );
}

function RecordView<Move>({
  page,
  onMove,
  onClose,
  closeLabel,
  busy,
  notice,
  testId,
}: {
  readonly page: RecordPage<Move>;
  readonly onMove: (move: Move) => void;
  readonly onClose: () => void;
  readonly closeLabel: string;
  readonly busy: boolean;
  readonly notice: ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  const { primary, secondary, send, more, warning } = page;
  return (
    <>
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {/* One thing leads: the figure when there is one, else whose record it is. */}
            <h2
              className={
                page.lead === null
                  ? 'text-title font-bold text-text'
                  : 'text-heading font-semibold text-text'
              }
              data-testid={`${testId}.title`}
            >
              {page.title}
            </h2>
            <p>
              <RecordNumber value={page.number} muted testId={`${testId}.number`} />
            </p>
            {page.lead === null ? null : (
              <p
                className="tabular mt-2 text-title font-bold text-text"
                data-testid={`${testId}.lead`}
              >
                {page.lead}
              </p>
            )}
          </div>
          {/* The rarer moves ("Lainnya") wait quietly beside close, as on a servisan. */}
          <div className="-mr-2 flex shrink-0 items-center gap-1">
            {more === null ? null : (
              <Menu
                trigger={
                  <Button
                    size="sm"
                    icon={Ellipsis}
                    label={more.label}
                    disabled={busy}
                    data-testid={`${testId}.more`}
                  />
                }
                items={more.moves.map((action) => ({
                  key: action.id,
                  label: action.label,
                  ...(action.danger === true ? { tone: 'danger' as const } : {}),
                  onSelect: () => onMove(action.move),
                }))}
              />
            )}
            <IconButton
              icon={X}
              label={closeLabel}
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid={`${testId}.stage`}>
              <Chip
                label={page.chip.label}
                icon={CHIP_ICON[page.chip.icon]}
                tone={page.chip.tone}
              />
            </span>
            {page.when === null ? null : (
              <span className="text-small text-text-muted" data-testid={`${testId}.when`}>
                {page.when}
              </span>
            )}
          </div>
          {primary === null && secondary === null && send === null ? null : (
            <div className="flex flex-wrap gap-2">
              {send === null ? null : (
                <Button
                  label={send.label}
                  icon={Send}
                  onClick={() => onMove(send.move)}
                  disabled={busy}
                  data-testid={`${testId}.${send.id}`}
                />
              )}
              {secondary === null ? null : (
                <Button
                  label={secondary.label}
                  onClick={() => onMove(secondary.move)}
                  disabled={busy}
                  data-testid={`${testId}.${secondary.id}`}
                />
              )}
              {primary === null ? null : (
                <Button
                  label={primary.label}
                  variant="primary"
                  onClick={() => onMove(primary.move)}
                  busy={busy}
                  disabled={busy}
                  data-testid={`${testId}.${primary.id}`}
                />
              )}
            </div>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 scroll-pane-6">
        <div className="flex flex-col gap-8 pb-10 pt-4">
          {notice}
          {warning === null ? null : (
            <div data-testid={`${testId}.${warning.id}`}>
              <Banner
                tone="warning"
                message={warning.text}
                // Under the words, at their end: the pane is too narrow for both side by side.
                footer={
                  warning.action === null ? undefined : (
                    <div className="ml-auto">
                      <Button
                        label={warning.action.label}
                        size="sm"
                        variant="secondary"
                        onClick={() => onMove(warning.action!.move)}
                        disabled={busy}
                        data-testid={`${testId}.${warning.action.id}`}
                      />
                    </div>
                  )
                }
              />
            </div>
          )}
          {page.reference === null && page.facts.length === 0 ? null : (
            <div className="flex flex-col gap-1">
              {page.reference === null ? null : (
                <p className="text-body text-text">{page.reference}</p>
              )}
              {page.facts.map((fact) => (
                <p
                  key={fact.id}
                  className={
                    fact.tone === 'text'
                      ? 'text-body text-text'
                      : 'tabular text-body text-text-muted'
                  }
                  data-testid={`${testId}.${fact.id}`}
                >
                  {fact.text}
                </p>
              ))}
            </div>
          )}
          {page.blocks.map((block) => (
            <Block key={block.id} block={block} onMove={onMove} busy={busy} testId={testId} />
          ))}
          {page.recorded === null ? null : (
            <p className="text-small text-text-muted">{page.recorded}</p>
          )}
          {page.last.length === 0 ? null : (
            // Apart and centred at the end, as every pane's final moves.
            <div className="flex flex-col items-center gap-1 pt-4">
              {page.last.map((action) => (
                <MoveLink
                  key={action.id}
                  action={action}
                  onMove={onMove}
                  busy={busy}
                  testId={testId}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

interface DrawingProps<Move> {
  readonly onMove: (move: Move) => void;
  readonly busy: boolean;
  readonly testId: string;
}

function Block<Move>({
  block,
  ...drawing
}: DrawingProps<Move> & { readonly block: RecordBlock<Move> }): React.JSX.Element {
  const { testId } = drawing;
  if (block.kind === 'text') {
    return (
      <p className="text-body text-text-muted" data-testid={`${testId}.${block.id}`}>
        {block.text}
      </p>
    );
  }
  return (
    <Section
      title={block.title}
      action={
        block.action === undefined ? undefined : (
          <MoveLink action={block.action} edge {...drawing} />
        )
      }
      testId={`${testId}.${block.id}`}
    >
      {block.kind === 'unread' ? (
        <QueryPanel query={block.query} onRetry={block.onRetry}>
          {() => null}
        </QueryPanel>
      ) : block.kind === 'history' ? (
        <Timeline
          entries={block.events.map(({ open, ...event }) => ({
            ...event,
            ...(open === undefined ? {} : { onPress: () => drawing.onMove(open) }),
          }))}
          testId={`${testId}.timeline`}
        />
      ) : block.kind === 'details' ? (
        block.details.length === 0 ? (
          <p className="text-body text-text-muted">{block.empty}</p>
        ) : (
          <FactGrid>
            {block.details.map((detail) => (
              <Fact
                key={detail.key}
                label={detail.label}
                value={detail.value}
                wide={detail.wide}
                testId={`${testId}.${block.id}.${detail.key}`}
              />
            ))}
          </FactGrid>
        )
      ) : block.rows.length === 0 && block.empty !== undefined ? (
        <p className="text-body text-text-muted">{block.empty}</p>
      ) : (
        <>
          <ul>
            {block.rows.map((row) => (
              <Row key={row.id} row={row} {...drawing} />
            ))}
          </ul>
          {block.note === undefined ? null : (
            <p className="pt-2 text-small text-warning" data-testid={`${testId}.${block.note.id}`}>
              {block.note.text}
            </p>
          )}
          {block.totals.length === 0 ? null : (
            <dl className="mt-2 flex flex-col gap-1">
              {block.totals.map((total) => (
                <TotalLine key={total.id} total={total} testId={`${testId}.${total.id}`} />
              ))}
            </dl>
          )}
        </>
      )}
    </Section>
  );
}

function Row<Move>({
  row,
  ...drawing
}: DrawingProps<Move> & { readonly row: RecordRow<Move> }): React.JSX.Element {
  const { onMove, testId } = drawing;
  const id = `${testId}.${row.id}`;
  const open = row.open;
  const action = row.action ?? null;
  const title = (
    <span className="min-w-0 flex-1 text-body text-text">{keepCodeWhole(row.title)}</span>
  );
  const under = (
    <>
      {row.detail === null ? null : (
        <span className="tabular whitespace-pre-line text-small text-text-muted">{row.detail}</span>
      )}
      {row.standing === undefined ? null : (
        <span className="tabular text-small font-semibold text-text">{row.standing}</span>
      )}
      {row.warning === null ? null : (
        <span className="text-small font-semibold text-warning">{row.warning}</span>
      )}
    </>
  );
  const end =
    row.count !== undefined ? (
      <span
        className={
          row.count.over
            ? 'tabular shrink-0 text-body font-semibold text-warning'
            : 'tabular shrink-0 text-body text-text-muted'
        }
        data-testid={`${id}.qty`}
      >
        {row.count.text}
      </span>
    ) : row.amount === null ? null : (
      <span
        className={
          row.struck === true
            ? 'tabular shrink-0 text-body text-text-muted line-through'
            : 'tabular shrink-0 text-body text-text'
        }
      >
        {formatMoney(row.amount)}
      </span>
    );
  if (open !== undefined) {
    return (
      <li className="border-b border-border last:border-b-0">
        <button
          type="button"
          onClick={() => onMove(open)}
          className="-mx-2 flex w-[calc(100%+1rem)] cursor-pointer items-baseline gap-4 px-2 py-2 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
          data-testid={id}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            {title}
            {under}
          </span>
          {end}
        </button>
      </li>
    );
  }
  return (
    <li className="border-b border-border py-2 last:border-b-0" data-testid={id}>
      <div className="flex items-start gap-4">
        {title}
        {end}
      </div>
      {/* The move ends under the amount, and goes under the details where it would squeeze them. */}
      <div className="flex flex-wrap items-start gap-x-4">
        <span className="flex min-w-0 flex-auto flex-col">{under}</span>
        {action === null ? null : (
          <div className="ml-auto">
            <MoveLink action={action} edge {...drawing} />
          </div>
        )}
      </div>
    </li>
  );
}

function TotalLine({
  total,
  testId,
}: {
  readonly total: RecordTotal;
  readonly testId: string;
}): React.JSX.Element {
  const strong = total.strong === true;
  return (
    <div
      className={[
        'flex items-baseline justify-between gap-4',
        total.ruled === true ? 'mt-1 border-t border-border pt-2' : '',
      ].join(' ')}
      data-testid={testId}
    >
      <dt className={strong ? 'text-body font-semibold text-text' : 'text-body text-text-muted'}>
        {total.label}
      </dt>
      <dd
        className={[
          'tabular whitespace-nowrap text-body',
          strong ? 'font-semibold text-text' : 'text-text-muted',
          total.struck === true ? 'text-text-muted line-through' : '',
        ].join(' ')}
      >
        {formatMoney(total.amount)}
      </dd>
    </div>
  );
}
