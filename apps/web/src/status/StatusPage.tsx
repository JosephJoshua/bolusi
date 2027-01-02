// The customer's status page: opened from the QR or link on their slip (or WhatsApp), on their own
// phone, usually over mobile data. One column; the status leads, then what they owe, the warranty
// and the history; contacting the store is the one action, in a bar at the bottom.
import {
  customerPageView,
  tn,
  type CustomerPagePick,
  type CustomerPagePrice,
  type CustomerPageView,
  type CustomerStatusTone,
} from '@bolusi/modules/repair/customer-page';
import { BrandMark, Button, ButtonLink, Timeline } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  CircleX,
  Clock,
  Link2Off,
  MessageCircle,
  PackageCheck,
  Phone,
  SearchX,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Column, Failed, Loading, Missing, Notice, StoreName } from '../page-parts.js';
import { answerPrice, fetchStatus, type StatusResult } from './api.js';

type Answer = 'agree' | 'decline';
/** Whether an answer settled the price, or why it did not go. */
type AnswerEnd = 'settled' | 'offline' | 'server';
/** What the last answer did, said above the page's money. */
type AnswerNotice = { readonly tone: 'success' | 'warning'; readonly message: string };

const TONE: Readonly<
  Record<CustomerStatusTone, { readonly icon: LucideIcon; readonly ring: string }>
> = {
  neutral: { icon: Wrench, ring: 'bg-info-bg text-info' },
  warning: { icon: Clock, ring: 'bg-warning-bg text-warning' },
  success: { icon: PackageCheck, ring: 'bg-success-bg text-on-success-bg' },
  danger: { icon: CircleX, ring: 'bg-danger-bg text-on-danger-bg' },
};

export function StatusPage({
  code,
  fetcher,
}: {
  readonly code: string;
  /** Tests pass their own; the page uses the browser's. */
  readonly fetcher?: typeof fetch | undefined;
}): React.JSX.Element {
  const [result, setResult] = useState<StatusResult | null>(null);
  const [reloading, setReloading] = useState(false);
  const [notice, setNotice] = useState<AnswerNotice | null>(null);

  const load = useCallback(async () => {
    setReloading(true);
    setNotice(null);
    const next = await fetchStatus(code, fetcher);
    // What is shown stays: the store's number may be just what someone without signal needs.
    setResult((shown) => (next.kind === 'failed' && shown?.kind === 'found' ? shown : next));
    if (next.kind === 'failed') {
      setNotice({
        tone: 'warning',
        message: tn(
          next.server ? 'repair.customerPage.error.server' : 'repair.customerPage.error.reload',
        ),
      });
    }
    setReloading(false);
  }, [code, fetcher]);

  const answer = useCallback(
    async (lineId: string, given: Answer): Promise<AnswerEnd> => {
      const sent = await answerPrice(code, lineId, given, fetcher);
      switch (sent.kind) {
        case 'answered':
          setResult({ kind: 'found', status: sent.status });
          setNotice({
            tone: 'success',
            message: tn(
              given === 'agree'
                ? 'repair.customerPage.pending.agreed'
                : 'repair.customerPage.pending.declined',
            ),
          });
          return 'settled';
        case 'decided':
          await load();
          setNotice({ tone: 'warning', message: tn('repair.customerPage.pending.decided') });
          return 'settled';
        case 'failed':
          return sent.server ? 'server' : 'offline';
      }
    },
    [code, fetcher, load],
  );

  useEffect(() => {
    document.title = tn('repair.customerPage.title');
    void load();
  }, [load]);

  if (result === null) return <Loading />;
  switch (result.kind) {
    case 'found':
      return (
        <Found
          view={customerPageView(result.status)}
          onReload={() => void load()}
          reloading={reloading}
          notice={notice}
          onAnswer={answer}
        />
      );
    case 'notFound':
      return (
        <Missing
          icon={SearchX}
          title={tn('repair.customerPage.notFound.title')}
          hint={tn('repair.customerPage.notFound.hint')}
          action={
            <div className="flex flex-col gap-3">
              <Button
                variant="primary"
                size="lg"
                label={tn('repair.customerPage.error.retry')}
                busy={reloading}
                onClick={() => void load()}
              />
              <ButtonLink href="/" size="lg" label={tn('repair.customerPage.notFound.retype')} />
            </div>
          }
        />
      );
    case 'ended':
      return (
        <Missing
          icon={Link2Off}
          title={tn('repair.customerPage.ended.title')}
          hint={tn('repair.customerPage.ended.hint')}
        />
      );
    case 'failed':
      return <Failed server={result.server} busy={reloading} onRetry={() => void load()} />;
  }
}

function Footer({ children }: { readonly children?: ReactNode }): React.JSX.Element {
  return (
    <footer className="mt-auto flex flex-col items-center gap-3 pt-6">
      {children}
      <BrandMark variant="wordmark" size={16} />
    </footer>
  );
}

function Rows({
  rows,
}: {
  readonly rows: readonly { readonly label: string; readonly amount: string }[];
}): React.JSX.Element {
  return (
    <dl className="flex flex-col gap-2">
      {rows.map((row) => (
        // A long label keeps a readable width and pushes its amount onto the next line, right-aligned.
        <div key={row.label} className="flex flex-wrap items-start gap-x-4">
          <dt className="min-w-0 flex-[1_1_10rem] break-words text-body text-text-muted">
            {row.label}
          </dt>
          <dd className="ml-auto shrink-0 whitespace-nowrap text-body font-semibold tabular-nums text-text">
            {row.amount}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Block({
  title,
  children,
  testId,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly testId?: string;
}): React.JSX.Element {
  return (
    <section data-testid={testId} className="flex flex-col gap-3">
      <h2 className="text-heading font-semibold text-text">{title}</h2>
      {children}
    </section>
  );
}

function failedText(why: 'offline' | 'server'): string {
  return tn(
    why === 'server' ? 'repair.customerPage.error.server' : 'repair.customerPage.pending.failed',
  );
}

/** Two answers side by side, so they are in sight together; only very large text stacks them. */
function AnswerButtons({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <div className="flex flex-wrap-reverse gap-3 [&>*]:grow [&>*]:basis-0 [&>*]:px-2!">
      {children}
    </div>
  );
}

function NewTotal({
  label,
  amount,
}: {
  readonly label: string;
  readonly amount: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-warning/30 pt-3">
      <span className="text-body text-text">{label}</span>
      <span className="ml-auto whitespace-nowrap text-body font-semibold tabular-nums text-text">
        {amount}
      </span>
    </div>
  );
}

/**
 * One price rise the customer may answer here. The answer is asked once more before it is sent,
 * since agreeing commits them to pay it; a failure shows beside the buttons that sent it.
 */
function PendingPrice({
  line,
  answer,
  onAnswer,
}: {
  readonly line: CustomerPagePrice;
  readonly answer: NonNullable<CustomerPagePrice['answer']>;
  readonly onAnswer: (lineId: string, answer: Answer) => Promise<AnswerEnd>;
}): React.JSX.Element {
  const [asking, setAsking] = useState<Answer | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<Exclude<AnswerEnd, 'settled'> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asking !== null) box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [asking, failed]);
  const send = async (given: Answer): Promise<void> => {
    setSending(true);
    setFailed(null);
    const end = await onAnswer(line.lineId, given);
    setSending(false);
    if (end === 'settled') setAsking(null);
    else setFailed(end);
  };
  return (
    <div
      ref={box}
      data-testid={`pending-price-${line.lineId}`}
      className="flex flex-col gap-3 border-t border-warning/30 pt-4 first-of-type:border-t-0 first-of-type:pt-0"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="min-w-0 flex-[1_1_10rem] break-words text-body text-text">{line.label}</p>
        <p className="ml-auto whitespace-nowrap text-heading font-semibold tabular-nums text-text">
          {line.amount}
        </p>
      </div>
      {answer.newTotal === null ? null : (
        <NewTotal label={tn('repair.customerPage.pending.newTotal')} amount={answer.newTotal} />
      )}
      {asking === null ? (
        <AnswerButtons>
          <Button
            size="lg"
            label={tn('repair.customerPage.pending.decline')}
            onClick={() => setAsking('decline')}
          />
          <Button
            variant="primary"
            size="lg"
            label={tn('repair.customerPage.pending.agree')}
            onClick={() => setAsking('agree')}
          />
        </AnswerButtons>
      ) : (
        <div
          role="group"
          aria-label={asking === 'agree' ? answer.confirmAgree : answer.confirmDecline}
          className="flex flex-col gap-3 border-t border-warning/30 pt-3"
        >
          <div className="flex flex-col gap-1">
            <p className="text-body font-semibold text-text">
              {asking === 'agree' ? answer.confirmAgree : answer.confirmDecline}
            </p>
            {asking === 'decline' ? (
              <p className="text-body text-text">
                {tn('repair.customerPage.pending.confirmDeclineHint')}
              </p>
            ) : null}
          </div>
          {failed !== null ? (
            <p role="alert" className="text-body text-on-danger-bg">
              {failedText(failed)}
            </p>
          ) : null}
          <AnswerButtons>
            <Button
              size="lg"
              label={tn('repair.customerPage.pending.back')}
              disabled={sending}
              onClick={() => {
                setAsking(null);
                setFailed(null);
              }}
            />
            <Button
              variant="primary"
              size="lg"
              label={tn(
                asking === 'agree'
                  ? 'repair.customerPage.pending.agreeYes'
                  : 'repair.customerPage.pending.declineYes',
              )}
              busy={sending}
              onClick={() => void send(asking)}
            />
          </AnswerButtons>
        </div>
      )}
    </div>
  );
}

/** A few prices the customer picks one from, or none; the pick is asked once more before it is sent. */
function PickOne({
  picks,
  onAnswer,
}: {
  readonly picks: readonly CustomerPagePick[];
  readonly onAnswer: (lineId: string, answer: Answer) => Promise<AnswerEnd>;
}): React.JSX.Element {
  const [asking, setAsking] = useState<CustomerPagePick | 'none' | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<Exclude<AnswerEnd, 'settled'> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asking !== null) box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [asking, failed]);
  const send = async (given: CustomerPagePick | 'none'): Promise<void> => {
    setSending(true);
    setFailed(null);
    // A no to one of them is a no to them all.
    const end = await (given === 'none'
      ? onAnswer(picks[0]!.lineId, 'decline')
      : onAnswer(given.lineId, 'agree'));
    setSending(false);
    if (end === 'settled') setAsking(null);
    else setFailed(end);
  };
  if (asking === null) {
    return (
      <>
        {picks.map((pick) => (
          <div
            key={pick.lineId}
            data-testid={`pick-price-${pick.lineId}`}
            className="flex items-center justify-between gap-4 border-b border-warning/30 pb-4"
          >
            <div className="min-w-0">
              <p className="break-words text-body text-text">{pick.label}</p>
              <p className="whitespace-nowrap text-heading font-semibold tabular-nums text-text">
                {pick.amount}
              </p>
            </div>
            <Button
              size="lg"
              label={tn('repair.customerPage.pending.pick')}
              aria-label={`${tn('repair.customerPage.pending.pick')} ${pick.label}`}
              onClick={() => setAsking(pick)}
            />
          </div>
        ))}
        <Button
          variant="text"
          size="lg"
          label={tn('repair.customerPage.pending.none')}
          onClick={() => setAsking('none')}
        />
      </>
    );
  }
  const text = asking === 'none' ? tn('repair.customerPage.pending.confirmNone') : asking.confirm;
  return (
    <div ref={box} role="group" aria-label={text} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <p className="break-words text-body font-semibold text-text">{text}</p>
        {asking === 'none' ? (
          <p className="text-body text-text">
            {tn('repair.customerPage.pending.confirmDeclineHint')}
          </p>
        ) : null}
      </div>
      {failed !== null ? (
        <p role="alert" className="text-body text-on-danger-bg">
          {failedText(failed)}
        </p>
      ) : null}
      <AnswerButtons>
        <Button
          size="lg"
          label={tn('repair.customerPage.pending.back')}
          disabled={sending}
          onClick={() => {
            setAsking(null);
            setFailed(null);
          }}
        />
        <Button
          variant="primary"
          size="lg"
          label={tn(
            asking === 'none'
              ? 'repair.customerPage.pending.declineYes'
              : 'repair.customerPage.pending.pickYes',
          )}
          busy={sending}
          onClick={() => void send(asking)}
        />
      </AnswerButtons>
    </div>
  );
}

function Found({
  view,
  onReload,
  reloading,
  notice,
  onAnswer,
}: {
  readonly view: CustomerPageView;
  readonly onReload: () => void;
  readonly reloading: boolean;
  readonly notice: AnswerNotice | null;
  readonly onAnswer: (lineId: string, answer: Answer) => Promise<AnswerEnd>;
}): React.JSX.Element {
  const tone = TONE[view.tone];
  const StatusIcon = tone.icon;
  const contact = view.whatsAppUrl !== null || view.phoneUrl !== null;
  // A rise the customer answers here is the page's one main action; any other change waiting is
  // the store's to settle, shown apart so its rows never seem to share those buttons.
  const answerable = view.pendingPrices.flatMap((line) =>
    line.answer === null ? [] : [{ line, answer: line.answer }],
  );
  const storeDecides = view.pendingPrices.filter((line) => line.answer === null);
  const asking = answerable.length > 0 || view.pickOne.length > 0;
  // The contact bar follows the column in one full-height stack, so on a short page it sits below
  // the footer instead of over it.
  return (
    <div className="flex min-h-full flex-col">
      <Column grow>
        <header className="flex flex-col gap-1">
          <StoreName name={view.storeName} />
          {view.storeLines.map((line) => (
            <p key={line} className="text-small text-text-muted">
              {line}
            </p>
          ))}
        </header>

        <section
          data-testid="status-card"
          className="flex flex-col gap-4 rounded-md border border-border bg-surface p-4"
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className={clsx(
                'flex size-10 shrink-0 items-center justify-center rounded-full',
                tone.ring,
              )}
            >
              <StatusIcon size={22} />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="text-title font-semibold text-text">{view.status}</h1>
              {view.reason === null ? null : (
                <p className="break-words text-body text-text">{view.reason}</p>
              )}
              {view.statusHint === null ? null : (
                <p className="text-body text-text-muted">{view.statusHint}</p>
              )}
            </div>
          </div>
          {view.claimPath === null ? null : (
            <div
              data-testid="status-claim-here"
              className="flex flex-col items-start gap-2 rounded-md bg-surface-alt p-3"
            >
              <p className="break-words text-body text-text">
                {tn('repair.customerPage.claimHere')}
              </p>
              <ButtonLink
                href={view.claimPath}
                variant="secondary"
                size="lg"
                label={tn('repair.customerPage.claimOpen')}
              />
            </div>
          )}
          {view.explanation === null ? null : (
            // What the technician noted, in plain words (the server writes it; docs/ai.md). A
            // quiet box of its own, so the status and what to do next still lead.
            <div className="flex flex-col gap-1 rounded-md bg-surface-alt p-3">
              <p className="flex items-center gap-2 text-small text-text-muted">
                <Wrench aria-hidden size={16} className="shrink-0" />
                {tn('repair.customerPage.explanation')}
              </p>
              <p
                data-testid="status-explanation"
                className="break-words text-body text-text [text-wrap:pretty]"
              >
                {view.explanation}
              </p>
            </div>
          )}
          <div className="flex flex-col gap-1 border-t border-border pt-4">
            <p className="break-words text-body font-semibold text-text">{view.device}</p>
            <p className="text-small text-text-muted">{view.reference}</p>
            {view.claim === null ? null : (
              <p className="text-small text-text-muted">{view.claim}</p>
            )}
          </div>
        </section>

        {notice === null ? null : <Notice tone={notice.tone} message={notice.message} />}

        {view.pickOne.length === 0 ? null : (
          <section
            data-testid="pick-price"
            className="flex flex-col gap-4 rounded-md bg-warning-bg p-4"
          >
            <h2 className="text-heading font-semibold text-text">
              {tn('repair.customerPage.pending.pickTitle')}
            </h2>
            <PickOne picks={view.pickOne} onAnswer={onAnswer} />
          </section>
        )}

        {answerable.length === 0 ? null : (
          <section
            data-testid="pending-prices"
            className="flex flex-col gap-4 rounded-md bg-warning-bg p-4"
          >
            <h2 className="text-heading font-semibold text-text">
              {tn('repair.customerPage.pending.title')}
            </h2>
            {answerable.map(({ line, answer }) => (
              <PendingPrice key={line.lineId} line={line} answer={answer} onAnswer={onAnswer} />
            ))}
            {view.allAgreedTotal === null ? null : (
              <NewTotal
                label={tn('repair.customerPage.pending.allAgreed')}
                amount={view.allAgreedTotal}
              />
            )}
          </section>
        )}

        {storeDecides.length === 0 ? null : (
          <Block title={tn('repair.customerPage.pending.storeTitle')} testId="store-prices">
            <Rows rows={storeDecides} />
          </Block>
        )}

        {view.money === null ? null : (
          <Block title={tn('repair.customerPage.money.title')} testId="money">
            <Rows rows={view.money.rows} />
            {view.money.due === null ? null : (
              <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
                <span className="text-body font-semibold text-text">{view.money.due.label}</span>
                <span className="whitespace-nowrap text-heading font-semibold tabular-nums text-text">
                  {view.money.due.amount}
                </span>
              </div>
            )}
          </Block>
        )}

        {view.warranty.length === 0 ? null : (
          <Block title={tn('repair.warranty.title')} testId="warranty">
            <ul className="flex flex-col gap-2">
              {view.warranty.map((line) => (
                <li key={line} className="break-words text-body text-text">
                  {line}
                </li>
              ))}
            </ul>
            {view.warrantyNote === null ? null : (
              <p className="text-small text-text-muted">{view.warrantyNote}</p>
            )}
          </Block>
        )}

        <Block title={tn('repair.customerPage.history')} testId="history">
          <Timeline
            entries={view.steps.map((step) => ({
              key: step.key,
              title: step.title,
              meta: step.meta,
            }))}
          />
        </Block>

        <Footer>
          <div className="flex flex-wrap items-center justify-center gap-x-2 text-small text-text-muted">
            <span>{view.updated}</span>
            <Button
              variant="text"
              size="sm"
              className="h-11!"
              label={tn('repair.customerPage.refresh')}
              busy={reloading}
              onClick={onReload}
            />
          </div>
        </Footer>
      </Column>

      {contact ? (
        <div className="sticky bottom-0 z-20 border-t border-border bg-surface">
          <div className="@container mx-auto flex w-full max-w-[520px] gap-3 px-4 py-3 text-body">
            {view.phoneUrl === null ? null : (
              <ButtonLink
                href={view.phoneUrl}
                size="lg"
                icon={Phone}
                label={tn('repair.customerPage.contact.call')}
                className="min-w-0 grow basis-0 px-2! @max-[19em]:[&_svg]:hidden"
              />
            )}
            {view.whatsAppUrl === null ? null : (
              <ButtonLink
                href={view.whatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                variant={asking ? 'secondary' : 'primary'}
                size="lg"
                icon={MessageCircle}
                label={tn('repair.customerPage.contact.whatsApp')}
                className="min-w-0 grow basis-0 px-2! @max-[19em]:[&_svg]:hidden"
              />
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
