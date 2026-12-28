// The card a piece of work Tanya AI filled in stands on in the chat (PC): what it is, what it holds,
// and its one next step. Once saved it says so in place, with the way to the record.
import { t } from '@bolusi/i18n';
import { Button } from '@bolusi/ui-web';
import {
  ArrowRight,
  Check,
  CircleMinus,
  Clock,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useContext, type ReactNode } from 'react';

import { DraftDropContext, DraftPlaceContext, useDraftTitle } from '../draft-drop.js';
import type { DraftLine } from '../draft.js';
import { UnreadFields, useHasUnread } from '../unread-fields.js';
import { ActionError } from './index.js';

export interface DraftAction {
  readonly label: string;
  readonly onPress: () => void;
}

export interface DraftCardProps {
  /** "Biaya toko · belum disimpan". */
  readonly title: string;
  /** The one thing it is about, large; null while its fields are open instead. */
  readonly headline: string | null;
  /** The headline is the amount being decided: larger than a name. */
  readonly amount?: boolean | undefined;
  readonly lines: readonly DraftLine[];
  /** The store it is for. */
  readonly place?: string | undefined;
  /** Beside the words: the receipt photo. */
  readonly aside?: ReactNode;
  /** The open fields, or words written for someone else. */
  readonly children?: ReactNode;
  /** What to look at: words, or what it is about and then each thing on its own line. */
  readonly warning?:
    string | { readonly said: string; readonly items: readonly string[] } | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly onClearError?: (() => void) | undefined;
  /** What still stops the button, said over it. */
  readonly hint?: string | null | undefined;
  /** The hint is something to see to first, not only what the button does. */
  readonly hintWarns?: boolean | undefined;
  /** The buttons end the line, under a list whose amounts end there too. */
  readonly actionsAtEnd?: boolean | undefined;
  readonly primary?:
    | (DraftAction & {
        readonly icon?: LucideIcon | undefined;
        readonly disabled?: boolean | undefined;
        readonly busy?: boolean | undefined;
      })
    | undefined;
  readonly secondary?: readonly (DraftAction & { readonly testId: string })[] | undefined;
  /** Nothing is left to do: what became of it, and where to see it. */
  readonly outcome?:
    | {
        readonly said: string;
        readonly tone: keyof typeof OUTCOME;
        readonly open?: DraftAction | undefined;
      }
    | undefined;
  readonly testId: string;
}

const OUTCOME = {
  success: { icon: Check, className: 'text-success' },
  warning: { icon: Clock, className: 'text-warning' },
  /** Something else comes first, where the link leads. */
  attention: { icon: TriangleAlert, className: 'text-warning' },
  muted: { icon: CircleMinus, className: 'text-text-muted' },
} as const;

/** Something to look at, marked, with what it is about under it. */
export function Warned({
  said,
  items = [],
}: {
  readonly said: string;
  readonly items?: readonly string[] | undefined;
}): React.JSX.Element {
  return (
    <div className="flex items-start gap-1.5 text-small">
      <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0 text-warning" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="font-semibold text-warning">{said}</p>
        {items.map((item) => (
          <p key={item} className="text-text">
            {item}
          </p>
        ))}
      </div>
    </div>
  );
}

export function DraftCard(props: DraftCardProps): React.JSX.Element {
  return (
    <UnreadFields>
      <DraftFrame {...props} />
    </UnreadFields>
  );
}

function DraftFrame({
  title,
  headline,
  amount = false,
  lines,
  place,
  aside,
  children,
  warning = null,
  errorCode = null,
  onClearError,
  hint = null,
  hintWarns = false,
  actionsAtEnd = false,
  primary,
  secondary = [],
  outcome,
  testId,
}: DraftCardProps): React.JSX.Element {
  const unread = useHasUnread();
  const warned = typeof warning === 'string' ? { said: warning, items: [] } : warning;
  const drop = useContext(DraftDropContext);
  const after = useContext(DraftPlaceContext).at > 1;
  const named = useDraftTitle(title);
  // Until it is saved, or being saved, it can be let go of.
  const droppable =
    drop !== null && primary !== undefined && primary.busy !== true && outcome === undefined;
  const open =
    outcome?.open === undefined ? null : (
      <Button
        variant="text"
        edge={primary === undefined ? 'end' : undefined}
        icon={ArrowRight}
        label={outcome.open.label}
        onClick={outcome.open.onPress}
        data-testid={`${testId}.open`}
      />
    );
  const Mark = outcome === undefined ? null : OUTCOME[outcome.tone].icon;
  return (
    <section
      className="flex flex-col gap-4 rounded-md border border-border bg-surface p-4"
      data-testid={testId}
    >
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-col">
            <p className="text-small font-semibold text-text-muted">{named}</p>
            {headline === null ? null : (
              <p
                className={`${amount ? 'text-title' : 'text-heading'} font-semibold tabular-nums text-text`}
              >
                {headline}
              </p>
            )}
          </div>
          {lines.length === 0 && place === undefined ? null : (
            <div className="flex flex-col gap-1">
              {lines.map((line, i) =>
                typeof line === 'string' ? (
                  <p key={i} className="text-body text-text">
                    {line}
                  </p>
                ) : line.tone === 'muted' ? (
                  <p key={i} className="text-small text-text-muted">
                    {line.said}
                  </p>
                ) : (
                  <Warned key={i} said={line.said} />
                ),
              )}
              {place === undefined ? null : <p className="text-small text-text-muted">{place}</p>}
            </div>
          )}
        </div>
        {aside === undefined || aside === null ? null : (
          <div className="w-28 shrink-0">{aside}</div>
        )}
      </div>
      {children}
      {warned === null ? null : (
        <div aria-live="polite">
          <Warned {...warned} />
        </div>
      )}
      {onClearError === undefined ? null : (
        <ActionError errorCode={errorCode} onDismiss={onClearError} />
      )}
      {outcome === undefined || Mark === null ? null : (
        <div
          className="flex min-h-9 animate-rise-in items-center justify-between gap-4"
          role="status"
          data-testid={`${testId}.outcome`}
        >
          <p
            className={`flex min-w-0 items-center gap-2 text-body font-semibold ${OUTCOME[outcome.tone].className}`}
          >
            <Mark size={18} aria-hidden className="shrink-0" />
            {outcome.said}
          </p>
          {primary === undefined ? open : null}
        </div>
      )}
      {!droppable || drop.failure === null ? null : (
        <div role="status" data-testid={`${testId}.dropFailed`}>
          <Warned said={t(`auth.assistant.dropFailed.${drop.failure}`)} />
        </div>
      )}
      {primary === undefined && secondary.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          {hint === null || unread ? null : hintWarns ? (
            <div data-testid={`${testId}.hint`}>
              <Warned said={hint} />
            </div>
          ) : (
            <p className="text-small font-semibold text-text-muted" data-testid={`${testId}.hint`}>
              {hint}
            </p>
          )}
          <div
            className={`flex flex-wrap items-center gap-2 ${actionsAtEnd ? 'text-button-end justify-end' : ''}`}
          >
            {primary === undefined ? null : (
              <Button
                variant={after ? 'secondary' : 'primary'}
                icon={primary.icon}
                label={primary.label}
                onClick={primary.onPress}
                disabled={primary.disabled === true || unread}
                busy={primary.busy}
                data-testid={`${testId}.primary`}
              />
            )}
            {/* With a next step still to take, the way to the record stands beside it. */}
            {primary === undefined ? null : open}
            {secondary.map((action) => (
              <Button
                key={action.testId}
                variant="text"
                label={action.label}
                onClick={action.onPress}
                data-testid={action.testId}
              />
            ))}
            {!droppable ? null : (
              <div className={actionsAtEnd ? 'order-first mr-auto' : 'ml-auto'}>
                <Button
                  variant="dangerText"
                  edge={actionsAtEnd ? 'start' : 'end'}
                  label={t('auth.assistant.drop')}
                  onClick={drop.ask}
                  data-testid={`${testId}.drop`}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
