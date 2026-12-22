// A record's page as the PC draws it in the pane beside its list (screen-kit/record-page.ts): the
// header with whose it is, where it stands and its moves, then its facts, its lists with their
// sums, who recorded it, and its final moves apart at the end.
import { formatMoney } from '@bolusi/i18n';
import { Banner, Button, Chip, IconButton, RecordNumber, Section } from '@bolusi/ui-web';
import { Ban, Check, Clock, TriangleAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';

import type {
  RecordAction,
  RecordBlock,
  RecordChipIcon,
  RecordPage,
  RecordTotal,
} from '../record-page.js';

const CHIP_ICON = {
  pending: Clock,
  check: Check,
  warning: TriangleAlert,
  remove: Ban,
} as const satisfies Record<RecordChipIcon, unknown>;

export interface RecordViewProps<Move> {
  readonly page: RecordPage<Move>;
  readonly onMove: (move: Move) => void;
  readonly onClose: () => void;
  readonly closeLabel: string;
  /** What a finished move left to say, above the page. */
  readonly notice?: ReactNode;
  readonly testId: string;
}

export function RecordView<Move>({
  page,
  onMove,
  onClose,
  closeLabel,
  notice = null,
  testId,
}: RecordViewProps<Move>): React.JSX.Element {
  const button = (
    action: RecordAction<Move>,
    variant?: 'primary' | 'text' | 'dangerText',
  ): React.JSX.Element => (
    <Button
      key={action.id}
      label={action.label}
      {...(action.spoken === undefined ? {} : { 'aria-label': action.spoken })}
      {...(variant === undefined ? {} : { variant })}
      onClick={() => onMove(action.move)}
      data-testid={`${testId}.${action.id}`}
    />
  );
  return (
    <>
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-title font-bold text-text">{page.title}</h2>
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
          <IconButton
            icon={X}
            label={closeLabel}
            className="-mr-2 shrink-0"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Chip label={page.chip.label} icon={CHIP_ICON[page.chip.icon]} tone={page.chip.tone} />
            {page.due === null ? null : (
              <span className="text-small text-text-muted" data-testid={`${testId}.due`}>
                {page.due}
              </span>
            )}
          </div>
          {page.primary === null && page.secondary === null ? null : (
            <div className="flex flex-wrap gap-2">
              {page.secondary === null ? null : button(page.secondary)}
              {page.primary === null ? null : button(page.primary, 'primary')}
            </div>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-8 px-6 pb-10 pt-4">
          {notice}
          {page.warning === null ? null : (
            <div data-testid={`${testId}.check`}>
              <Banner tone="warning" message={page.warning} />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <p className="text-body text-text">{page.reference}</p>
            {page.facts.map((fact) => (
              <p
                key={fact.id}
                className={
                  fact.tone === 'text' ? 'text-body text-text' : 'tabular text-body text-text-muted'
                }
                data-testid={`${testId}.${fact.id}`}
              >
                {fact.text}
              </p>
            ))}
          </div>
          {page.blocks.map((block) => (
            <Block key={block.id} block={block} button={button} testId={testId} />
          ))}
          <p className="text-small text-text-muted">{page.recorded}</p>
          {page.last.length === 0 ? null : (
            // Apart and centred at the end, as every pane's final moves.
            <div className="flex flex-col items-center gap-1 pt-4">
              {page.last.map((action) =>
                button(action, action.danger === true ? 'dangerText' : 'text'),
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Block<Move>({
  block,
  button,
  testId,
}: {
  readonly block: RecordBlock<Move>;
  readonly button: (
    action: RecordAction<Move>,
    variant?: 'text' | 'dangerText',
  ) => React.JSX.Element;
  readonly testId: string;
}): React.JSX.Element {
  if (block.kind === 'text') {
    return (
      <p className="text-body text-text-muted" data-testid={`${testId}.${block.id}`}>
        {block.text}
      </p>
    );
  }
  return (
    <Section title={block.title} testId={`${testId}.${block.id}`}>
      <ul>
        {block.rows.map((row) => (
          <li
            key={row.id}
            className="flex items-baseline gap-4 border-b border-border py-2"
            data-testid={`${testId}.${row.id}`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body text-text">{row.title}</span>
              {row.detail === null ? null : (
                <span className="tabular text-small text-text-muted">{row.detail}</span>
              )}
              {row.warning === null ? null : (
                <span className="text-small font-semibold text-warning">{row.warning}</span>
              )}
            </span>
            {row.action == null
              ? null
              : button(row.action, row.action.danger === true ? 'dangerText' : 'text')}
            <span
              className={
                row.struck === true
                  ? 'tabular shrink-0 text-body text-text-muted line-through'
                  : 'tabular shrink-0 text-body text-text'
              }
            >
              {formatMoney(row.amount)}
            </span>
          </li>
        ))}
      </ul>
      {block.totals.length === 0 ? null : (
        <dl className="mt-2 flex flex-col gap-1">
          {block.totals.map((total) => (
            <TotalLine key={total.id} total={total} testId={`${testId}.${total.id}`} />
          ))}
        </dl>
      )}
    </Section>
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
