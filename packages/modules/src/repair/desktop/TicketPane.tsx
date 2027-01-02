// One repair beside the board: who and what, the next steps this user may take, the price with its
// changes, every photo, the condition at intake and the history. Steps that need input open a
// dialog; the rest run in place. Live like the phone's ticket: a change synced in from another
// device redraws it, and an open dialog says when that change means it can no longer finish.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { formatDayTime, formatDayTimeInText, formatMoney, joinFactsWhole, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  Fact,
  FactGrid,
  FreshGlow,
  IconButton,
  Menu,
  PatternPad,
  PhotoTile,
  PhotoViewer,
  RollingText,
  Section,
  StatePanel,
  Timeline,
  Tooltip,
} from '@bolusi/ui-web';
import {
  Check,
  Clock,
  CloudOff,
  Ellipsis,
  Eye,
  EyeOff,
  MessageCircle,
  Plus,
  Printer,
  SearchX,
  ShieldCheck,
  TriangleAlert,
  UserRound,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { rejectedCount, useRecordHistory } from '../../screen-kit/index.js';
import { TicketVideoSection } from './video.js';
import { WrongGradeSection } from './WrongGradeSection.js';
import { CustomerReplies } from './CustomerReplies.js';
import { CustomerNoteLine } from './CustomerNote.js';
import { PastRepairs, PhoneRepairs } from './PastRepairs.js';
import {
  MESSAGE_ACTION_KEY,
  customerMessageUrl,
  type CustomerMessageKind,
} from '../customer-message.js';
import { useRecordCustomerMessage } from '../customer-reminder.js';
import { decodeScreenLock, patternSteps } from '../screen-lock.js';
import {
  correctableLine,
  discountsStanding,
  finishedRepair,
  amountOwed,
  balanceLabelKey,
  canChangeClaimReason,
  canSetRepairTypes,
  canTakeParts,
  donorPhone,
  canUseParts,
  takePartIsCorrection,
  claimIntakeDraft,
  nextPhoneIntakeDraft,
  besideFact,
  finalActions,
  downPaymentActions,
  type DownPaymentMode,
  type DownPaymentOffer,
  paidLabelKey,
  partUse,
  repairNotCharged,
  ticketBalance,
  ticketMoneyActions,
  type Balance,
  ticketMoneyTarget,
  endedUnrepaired,
  ticketStatus,
  checksPhones,
  flagsMissing,
  flagsUncollected,
  uncollectedDays,
  type IntakeDraft,
  type TicketAction,
  type TicketStep,
  repairedDoneKey,
  messagesFact,
  waitingFact,
  customerWaits,
  collectedBy,
  otherPhone,
  phonesOf,
} from '../flows.js';
import { readyByDone } from '../ready-by-and-notes.js';
import { flaggedMissing } from '../phone-check.js';
import {
  stepBesideCancel,
  ticketMainStep,
  type TicketMainStep,
  useTicketPage,
  waitingCancel,
  waitingKinds,
} from '../ticket-page.js';
import {
  asksRepairTypes,
  type AfterRepairTypes,
  TICKET_DONE_KEY,
  correctedFrom,
  priceToCorrect,
  lineCaption,
  lineWaits,
  openStepStale,
  ticketActionLabel,
  ticketMove,
  ticketPageActions,
  ticketPhotos,
  type TicketPhoto,
  lastCall,
  ticketNotes,
} from '../ticket-view.js';
import type { QuoteLineRow, TicketDetailRow } from '../queries.js';
import { agreedRisks, risksLines, risksMeta } from '../agreed-risks.js';
import { damageCostText, damageMeta, shopDamage } from '../shop-damage.js';
import { tn, type RepairKey } from '../i18n.js';
import { ApprovalDialog, ApprovalSection } from '../../approvals/desktop/ApprovalViews.js';
import { ta } from '../../approvals/i18n.js';
import { describeRepairApproval } from '../approval-copy.js';
import {
  cancelFeeText,
  downPaymentTitleKey,
  historyEntry,
  LOCK_KIND_KEY,
  PRICE_KIND_KEY,
  optionLabel,
  paidRow,
  failedMessageNote,
  messagesAnswerKey,
  remindedLine,
  claimReasonLabel,
  repairTypeLines,
  warrantyLine,
  outcomeText,
  outcomeTextLabel,
  endFeeLabel,
  forStoreFact,
  lostOutsideNote,
  outsideFact,
  outsideFrom,
  technicianLabel,
} from '../labels.js';
import {
  useDueReviewLink,
  useRepairRuntime,
  useStoreDisplayName,
  useHolderLeft,
  useUncollectedLimit,
} from '../runtime.js';
import { reminderSummary } from '../reminders.js';

import { ActionError, QueryPanel, RecordName } from '../../screen-kit/desktop/index.js';
import { tm } from '../../money/i18n.js';
import {
  ReceiveDebtDialog,
  ReduceChargeDialog,
  RefundDialog,
} from '../../money/desktop/KasDialogs.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { claimReasonOf } from '../claim-reason.js';
import type { CostPrefill, NamedBalance } from '../../money/kas.js';
import { tsales } from '../../sales/i18n.js';
import { useTicketDebt } from '../ticket-debt.js';
import type { OutsideJob } from '../outside-jobs.js';
import { useOutsideJobs } from '../outside-pay.js';
import { PartsFromPhoneSection } from '../../inventory/desktop/FromPhone.js';
import { TakePartDialog, UsedPartsSection } from '../../inventory/desktop/UsedParts.js';
import { ti } from '../../inventory/i18n.js';
import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import { awaitedPart } from '../awaited-part.js';
import {
  CatalogPhoto,
  CopyablePhone,
  DeviceSpecs,
  StatusChip,
  photoLabels,
  usePhotoState,
} from './parts.js';
import {
  AssignDialog,
  CancelDialog,
  CorrectDetailsDialog,
  DownPaymentDialog,
  HandoverDialog,
  PriceChangeDialog,
  PriceCorrectionDialog,
  PriceToCorrectDialog,
  PrintDialog,
  OfferPricesDialog,
  PickPriceDialog,
  ProposalDialog,
  ClaimReasonDialog,
  RepairTypesDialog,
  UndoHandoverDialog,
  ReleaseDeviceDialog,
  SendDeviceOutDialog,
  TakeDeviceBackDialog,
  OutsidePriceDialog,
  MarkLostDialog,
  ReopenCancelledDialog,
  ChangeCancelFeeDialog,
  WaitForPartsDialog,
  UnrepairableDialog,
  WorkPhotosDialog,
  AddNoteDialog,
  AgreeRisksDialog,
  ShopDamageDialog,
  LogCallDialog,
  ChangeReadyByDialog,
} from './steps.js';
import { choicesOpen, choicesWith, waitingAmount, waitingDecisions } from '../price-choices.js';
import { CUSTOMER_RECORD_KIND } from '../everywhere.js';
import { isFinalMove, ticketMoveSections, type TicketMove } from '../ticket-moves.js';
import { TICKET_MOVE_ICON } from './move-icons.js';
import { PaneActions } from '../../screen-kit/desktop/pane-actions.js';

type Step =
  | { readonly kind: 'none' }
  | Exclude<TicketStep, { readonly lineId: string }>
  /** Which of several prices was typed wrong. */
  | { readonly kind: 'pickPrice' }
  /** The price as it read when its correction opened. */
  | {
      readonly kind: 'correctPrice';
      readonly lineId: string;
      readonly was: number;
      readonly line: QuoteLineRow;
    }
  | { readonly kind: 'proposal'; readonly lineId: string; readonly line: QuoteLineRow }
  | { readonly kind: 'downPayment'; readonly mode: DownPaymentMode }
  /** `then`: the step that asked for them first. */
  | { readonly kind: 'repairTypes'; readonly then?: AfterRepairTypes }
  | { readonly kind: 'claimReason' }
  | { readonly kind: 'outsidePrice'; readonly job: OutsideJob }
  | { readonly kind: 'print' }
  | { readonly kind: 'approval'; readonly requestId: string }
  | { readonly kind: 'refund' }
  | { readonly kind: 'reduce'; readonly suggested?: number }
  /** Kas's payment dialog, on what was owed when it was opened. */
  | { readonly kind: 'receive'; readonly balance: NamedBalance }
  | { readonly kind: 'takePart' };

/** How many steps stand under the customer's name: as many as fit one line of the pane. */
const PANE_STEPS = 2;

/** One thing this person can do from here, as a button or a line of "Lainnya". */
interface PaneMove {
  readonly key: TicketMove;
  readonly label: string;
  /** What a screen reader says where the label alone is short. */
  readonly name?: string | undefined;
  readonly testId?: string | undefined;
  readonly run: () => void;
}

export interface TicketPaneProps {
  readonly ticketId: string;
  /** An intake opened it just now: the number lands like a stamp. */
  readonly justOpened?: boolean | undefined;
  /** The clock a phone's wait is counted against (phones not collected). */
  readonly now: () => number;
  readonly onClose: () => void;
  /** Where a refused change is explained; without it the banner only says so. */
  readonly onOpenSyncStatus?: (() => void) | undefined;
  /** Starts an intake from this servisan (a warranty claim, the customer's next phone); without it neither is offered. */
  readonly onStartClaim?: ((draft: IntakeDraft) => void) | undefined;
  /** Opens a part taken for a servisan on its Barang page; without it the part's name only reads. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  /** Opens Kas's store-cost form filled in, to pay an outside technician; without it, no button. */
  readonly onRecordCost?: ((prefill: CostPrefill) => void) | undefined;
  /** Opens a linked servisan: the one a claim is on, or a claim on this one. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  /** Just opened by an intake: offers its slip at once, as the customer is still at the counter. */
  readonly printFirst?: boolean | undefined;
  /** The slip was offered, so coming back to this servisan later does not offer it again. */
  readonly onPrintOffered?: (() => void) | undefined;
  /** Opened from Perlu dicek on one of its requests: the answer opens with it. Read once. */
  readonly answerRequestId?: string | undefined;
}

export function TicketPane({
  ticketId,
  justOpened = false,
  now,
  printFirst = false,
  onPrintOffered,
  onClose,
  onOpenSyncStatus,
  onStartClaim,
  onOpenPart,
  onRecordCost,
  onOpenTicket,
  answerRequestId,
}: TicketPaneProps): React.JSX.Element {
  const openHistory = useRecordHistory();
  const {
    runtime,
    can,
    money,
    runner,
    query,
    ticket,
    reload,
    done,
    setDone,
    changed,
    runInPlace,
    markFound,
    setWaiting,
    setMessagesAgreed,
    sendsMessages,
    replies,
    priceWaits,
  } = useTicketPage(ticketId, 'desk.ticket');
  const outsideJobs = useOutsideJobs(ticket);
  const debt = useTicketDebt(ticket, now);
  const ended = ticket === undefined ? null : endedUnrepaired(ticket);
  const printing = runtime.printing;
  const [step, setStep] = useState<Step>(() =>
    answerRequestId === undefined
      ? { kind: 'none' }
      : { kind: 'approval', requestId: answerRequestId },
  );
  const say = (key: RepairKey | undefined): void => setDone(key === undefined ? null : tn(key));
  // An open step outlives a failed re-read: it keeps the last good ticket, so photos taken and
  // text typed in a dialog are not thrown away by a hiccup in the background.
  const lastTicket = useRef<TicketDetailRow | undefined>(undefined);
  if (ticket !== undefined) lastTicket.current = ticket;
  const stepTicket = ticket ?? lastTicket.current;
  const statuses = query.status === 'ready' ? (query.data.statuses[ticketId] ?? []) : [];
  const reviewLink = useDueReviewLink(ticketId, now());
  const uncollectedLimit = useUncollectedLimit();
  const limitDays = uncollectedLimit.status === 'ready' ? uncollectedLimit.data.days : null;
  const holderLeft = useHolderLeft(ticket?.technicianId ?? null);
  const { actions, layout, messageKind, untold, claimAction } = ticketPageActions(ticket, can, {
    userId: runtime.userId,
    now: now(),
    statusSite: runtime.statusSite,
    offersClaim: onStartClaim !== undefined,
    reviewLink,
    uncollectedLimit: limitDays,
    holderLeft,
    waitingAsks: query.status === 'ready' ? waitingKinds(query.data.approvals, runtime.roomOf) : [],
  });
  const stale = openStepStale(
    // Choosing which price to put right is a price change, until one is chosen.
    step.kind === 'pickPrice' ? { kind: 'changePrice' } : step,
    ticket,
    can,
    runtime.userId,
    now(),
    limitDays,
  );

  // The slip the customer takes away is offered as soon as there is one: after the intake, and after
  // the handover once the servisan reads as picked up (its slip prints what was handed over).
  const [printNext, setPrintNext] = useState<'opened' | 'returned' | null>(
    printFirst ? 'opened' : null,
  );
  useEffect(() => {
    if (printNext === null || ticket === undefined || step.kind !== 'none') return;
    if (printNext === 'returned' && ticket.location !== 'returned') return;
    setPrintNext(null);
    if (printNext === 'opened') onPrintOffered?.();
    if (printing !== undefined) setStep({ kind: 'print' });
  }, [printNext, ticket, step.kind, printing, onPrintOffered]);
  const closeStep = (): void => setStep({ kind: 'none' });
  const finishStep = (said: RepairKey | undefined): void => {
    closeStep();
    say(said);
  };
  // A request sent instead of the step: it waits on an owner, and says so.
  const asked = (): void => {
    closeStep();
    setDone(ta('approvals.done.asked'));
  };

  const perform = (action: TicketAction, row: TicketDetailRow): void => {
    setDone(null);
    const move = ticketMove(action, row);
    if (move === null) return;
    if (move.kind === 'run') runInPlace(action, move.command);
    else {
      const typesFirst = asksRepairTypes(move.step.kind, row, can);
      setStep(typesFirst === null ? move.step : { kind: 'repairTypes', then: typesFirst });
    }
  };

  const storeName = useStoreDisplayName();
  // Writes the message and opens WhatsApp on the customer's number; the person checks it and sends.
  const recordMessage = useRecordCustomerMessage(runner);
  const sendMessage = (kind: CustomerMessageKind, row: TicketDetailRow): void => {
    const url = customerMessageUrl(kind, row, storeName, runtime.statusSite, undefined, reviewLink);
    if (url === null) return;
    setDone(null);
    openLink(url);
    recordMessage(kind, row.id);
  };

  const approvals = query.status === 'ready' ? query.data.approvals : [];
  const cancelAsked = waitingCancel(approvals);
  const next = stepBesideCancel(cancelAsked, layout.next);
  const main =
    ticket === undefined
      ? null
      : ticketMainStep(
          approvals,
          next,
          ticketMoneyActions(ticket, runtime.hasPermission),
          runtime.roomOf,
        );
  const closedThere = ticket === undefined ? null : (forStoreFact(ticket)?.closed ?? null);

  const label = (action: TicketAction): string =>
    ticketActionLabel(action, can, ticket?.technicianId ?? null, ticket?.quoteLines);

  const contextual = (action: TicketAction, row: TicketDetailRow): ReactNode =>
    besideFact(action, row) && actions.includes(action) && next !== action ? (
      // The short word beside a fact ("Ubah"), named in full on hover.
      <Tooltip label={label(action)}>
        <Button
          label={
            action === 'assign'
              ? tn(
                  row.technicianId === null
                    ? 'repair.action.assignShort'
                    : 'repair.action.reassignShort',
                )
              : action === 'changeCancelFee'
                ? tn('repair.cancelFee.short')
                : action === 'changeReadyBy' || action === 'agreeRisks' || action === 'shopDamage'
                  ? t('core.action.edit')
                  : label(action)
          }
          aria-label={label(action)}
          variant="text"
          size="sm"
          className="-my-1"
          onClick={() => perform(action, row)}
          disabled={runner.busy}
          data-testid={`repair.desk.ticket.action.${action}`}
        />
      </Tooltip>
    ) : null;

  const banner =
    runner.errorCode !== null ? (
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
    ) : rejectedCount(statuses) > 0 ? (
      <Banner
        tone="danger"
        message={t('sync.pc.rejectedBanner', { count: rejectedCount(statuses) })}
        action={
          onOpenSyncStatus === undefined ? undefined : (
            <Button
              label={tn('repair.board.checkSync')}
              variant="text"
              size="sm"
              className="-my-1"
              onClick={onOpenSyncStatus}
            />
          )
        }
      />
    ) : done !== null ? (
      <Banner
        tone="info"
        message={done}
        onDismiss={() => setDone(null)}
        dismissLabel={t('core.action.close')}
      />
    ) : null;

  return (
    <section
      aria-label={ticket?.ticketNumber ?? tn('repair.ticket.title')}
      data-testid="repair.desk.ticket"
      // Focusable so Enter on the board can move the keyboard here.
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <QueryPanel query={query} onRetry={reload}>
        {(data) =>
          data.ticket === undefined ? (
            <StatePanel
              icon={SearchX}
              title={t('core.notYetHere.title')}
              hint={t('core.notYetHere.hint')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId="repair.desk.ticket.missing"
            />
          ) : (
            <>
              {renderHeader(data.ticket)}
              <div className="min-h-0 flex-1 scroll-pane-6">
                <div className="flex flex-col gap-8 pb-10 pt-2">{renderBody(data.ticket)}</div>
              </div>
            </>
          )
        }
      </QueryPanel>
      {stepTicket === undefined ? null : renderStep(stepTicket)}
    </section>
  );

  function renderNotes(row: TicketDetailRow): React.JSX.Element | null {
    const notes = ticketNotes(row);
    if (notes.length === 0) return null;
    return (
      <Section
        title={tn('repair.ticket.notes')}
        action={
          actions.includes('addNote') ? (
            <Button
              label={tn('repair.ticket.addNote')}
              aria-label={label('addNote')}
              variant="text"
              size="sm"
              className="-my-1"
              onClick={() => perform('addNote', row)}
              disabled={runner.busy}
              data-testid="repair.desk.ticket.notes.add"
            />
          ) : undefined
        }
        testId="repair.desk.ticket.notes"
      >
        <ul className="flex flex-col gap-3">
          {notes.map((note) => (
            <li key={note.id}>
              <p className="whitespace-pre-line break-words text-body text-text">{note.text}</p>
              <p className="text-small text-text-muted">{note.meta}</p>
            </li>
          ))}
        </ul>
      </Section>
    );
  }

  function renderHeader(row: TicketDetailRow): React.JSX.Element {
    const pending = statuses.includes('local');
    // The counter and owners call the customer about a phone left too long; technicians need not.
    const waited =
      flagsUncollected(can) && uncollectedLimit.status === 'ready'
        ? uncollectedDays(row, uncollectedLimit.data.days, now())
        : null;
    const inventory = runtime.inventory;
    // Just taken in, its customer may still have phones on the counter.
    const nextPhone =
      justOpened && can.intake && onStartClaim !== undefined ? nextPhoneIntakeDraft(row) : null;
    const step = (action: TicketAction): PaneMove => ({
      key: action,
      label: label(action),
      testId: `repair.desk.ticket.action.${action}`,
      run: () => perform(action, row),
    });
    // Likeliest first: the first two stand under the name, the rest wait in "Lainnya".
    const leading: readonly PaneMove[] = [
      ...(main === null || main.kind === 'action' ? [] : [mainMove(main)]),
      ...(next === null ? [] : [step(next)]),
      ...(nextPhone === null
        ? []
        : [
            {
              key: 'nextPhone' as const,
              label: tn('repair.action.nextPhone'),
              name: tn('repair.action.nextPhoneFull'),
              testId: 'repair.desk.ticket.action.nextPhone',
              run: () => onStartClaim?.(nextPhone),
            },
          ]),
      ...(layout.alternative === null ? [] : [step(layout.alternative)]),
      ...(messageKind === null
        ? []
        : [
            {
              key: 'message' as const,
              label: tn(MESSAGE_ACTION_KEY[messageKind]),
              testId: 'repair.desk.ticket.action.message',
              run: () => sendMessage(messageKind, row),
            },
          ]),
      ...(claimAction === null
        ? []
        : [
            {
              key: 'warrantyClaim' as const,
              label: tn('repair.warrantyClaim.action'),
              testId: 'repair.desk.ticket.action.warrantyClaim',
              run: () => onStartClaim?.(claimIntakeDraft(row, tn('repair.warrantyClaim.line'))),
            },
          ]),
    ];
    const bar = leading.slice(0, PANE_STEPS);
    // The one filled button: where the other store closed its servisan on this phone, the warning on
    // top leads instead of a step of the servisan's own.
    const filled = main !== null && (main.kind !== 'action' || closedThere === null);
    const more: readonly PaneMove[] = [
      ...leading.slice(PANE_STEPS),
      ...layout.more
        // Without a number there was nobody to ring.
        .filter((action) => action !== 'logCall' || phonesOf(row).length > 0)
        .map(step),
      // Corrections to a servisan that went home (money back, a part taken late) are never a button
      // of their own that reads as the next step.
      ...(ticketMoneyActions(row, runtime.hasPermission).refund === 'correction'
        ? [
            {
              key: 'refund' as const,
              label: tm('money.refund.title'),
              run: () => {
                setDone(null);
                setStep({ kind: 'refund' });
              },
            },
          ]
        : []),
      ...(inventory !== undefined &&
      inventory.hasPermission(INVENTORY_PERMISSION.read) &&
      takePartIsCorrection(row) &&
      canTakeParts(row, runtime.userId, inventory.hasPermission)
        ? [
            {
              key: 'takePart' as const,
              label: ti('inventory.use.takeTitle'),
              run: () => {
                setDone(null);
                setStep({ kind: 'takePart' });
              },
            },
          ]
        : []),
      // Who changed this servisan and when, for an owner.
      ...(openHistory === null
        ? []
        : [
            {
              key: 'history' as const,
              label: t('auth.audit.title'),
              run: () => openHistory({ id: row.id, name: row.ticketNumber }),
            },
          ]),
      // HP hilang only here; the others also stand at the end of the page.
      ...finalActions(actions, 'menu').map(step),
    ];
    const moreItems = ticketMoveSections(more).flatMap(({ label: heading, items }, section) =>
      items.map((move, index) => ({
        key: move.key,
        label: move.label,
        icon: TICKET_MOVE_ICON[move.key],
        tone: isFinalMove(move.key) ? ('danger' as const) : ('plain' as const),
        separated: section > 0 && index === 0,
        heading: index === 0 ? (heading ?? undefined) : undefined,
        onSelect: move.run,
        // The final ones are named so at the end of the page too.
        testId: isFinalMove(move.key) ? undefined : move.testId,
      })),
    );
    return (
      <header className="relative isolate flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        {/* The open servisan glows once when another device changes it. */}
        <FreshGlow id={row.id} />
        <div className="flex items-start gap-2">
          <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-2">
            <span
              className={`tabular shrink-0 whitespace-nowrap text-body font-semibold text-text-muted${
                justOpened ? ' animate-stamp' : ''
              }`}
              data-testid="repair.desk.ticket.number"
            >
              {row.ticketNumber}
            </span>
            {/* Not synced yet: the board's quiet cloud beside the number, not a chip that pushes
                the header onto a second line. */}
            {pending ? (
              <Tooltip label={t('sync.chip.pending')}>
                <span
                  role="img"
                  aria-label={t('sync.chip.pending')}
                  className="-ml-1 text-text-muted"
                  data-testid="repair.desk.ticket.pending"
                >
                  <CloudOff size={14} aria-hidden />
                </span>
              </Tooltip>
            ) : null}
            <StatusChip status={ticketStatus(row)} />
            {ended === null ? null : (
              <span className="contents" data-testid="repair.desk.ticket.ended">
                <StatusChip status={ended} />
              </span>
            )}
            {debt === null ? null : (
              <span className="contents" data-testid="repair.desk.ticket.unpaid">
                <Chip
                  label={tn('repair.board.owed', { amount: formatMoney(debt.balance.balance) })}
                  icon={Wallet}
                  tone="warning"
                />
              </span>
            )}
            {customerWaits(row) ? (
              <span className="contents" data-testid="repair.desk.ticket.waitingChip">
                <Chip label={tn('repair.board.waiting')} icon={UserRound} tone="warning" />
              </span>
            ) : null}
            {cancelAsked === undefined ? null : (
              <span className="contents" data-testid="repair.desk.ticket.cancelWaiting">
                <Chip label={tn('repair.approval.cancelWaiting')} icon={Clock} tone="warning" />
              </span>
            )}
            {row.claimOf === null ? null : (
              <Chip label={tn('repair.warrantyClaim.title')} icon={ShieldCheck} tone="info" />
            )}
            {waited === null ? null : (
              <Chip
                label={tn('repair.board.waited', { days: waited })}
                icon={TriangleAlert}
                tone="warning"
              />
            )}
          </div>
          {/* Printing and the rarer moves ("Lainnya") wait quietly beside close, so the action row
              below holds only buttons and never loses a line to an icon. */}
          <div className="-mr-2 ml-auto flex shrink-0 items-center gap-1">
            {printing === undefined ? null : (
              <IconButton
                icon={Printer}
                label={tn('repair.print.title')}
                onClick={() => {
                  setDone(null);
                  setStep({ kind: 'print' });
                }}
                disabled={runner.busy}
                data-testid="repair.desk.ticket.action.print"
              />
            )}
            {moreItems.length === 0 ? null : (
              <Menu
                trigger={
                  <Button
                    size="sm"
                    icon={Ellipsis}
                    label={tn('repair.action.more')}
                    disabled={runner.busy}
                    data-testid="repair.desk.ticket.more"
                  />
                }
                items={moreItems}
              />
            )}
            <IconButton
              icon={X}
              label={tn('repair.desk.closeTicket')}
              onClick={onClose}
              data-testid="repair.desk.ticket.close"
            />
          </div>
        </div>
        <div>
          <div className="flex items-baseline gap-2">
            <h2
              className="min-w-0 text-title font-bold text-text"
              data-testid="repair.desk.ticket.customer"
            >
              <RecordName
                record={{ kind: CUSTOMER_RECORD_KIND, id: row.customerId }}
                name={row.customerName}
                heading
                testId="repair.desk.ticket.customerOpen"
              />
            </h2>
            {contextual('correctDetails', row)}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-text-muted">
            {row.customerPhone === null ? null : (
              <CopyablePhone phone={row.customerPhone} testId="repair.desk.ticket.phone" />
            )}
            {otherPhone(row) === null ? null : (
              <span className="inline-flex items-center gap-1">
                <CopyablePhone
                  phone={otherPhone(row) ?? ''}
                  testId="repair.desk.ticket.otherPhone"
                />
                {tn('repair.customer.otherPhone')}
              </span>
            )}
            <span>
              {tn('repair.desk.receivedBy', {
                at: formatDayTimeInText(row.createdAt),
                name: row.createdByName ?? '–',
              })}
            </span>
          </div>
          <CustomerNoteLine customerId={row.customerId} testId="repair.desk.ticket.customerNote" />
        </div>
        {flagsMissing(can) && flaggedMissing(row) && row.missingSince !== null ? (
          // The last check of the phones did not find it: whoever has it in hand says so here.
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-danger-bg px-3 py-2"
            data-testid="repair.desk.ticket.missing"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 text-body font-semibold text-on-danger-bg">
              <TriangleAlert size={16} className="shrink-0" aria-hidden />
              {tn('repair.check.missingSince', { time: formatDayTimeInText(row.missingSince) })}
            </span>
            {checksPhones(can) ? (
              <Button
                label={tn('repair.check.foundIt')}
                size="sm"
                onClick={markFound}
                disabled={runner.busy}
                data-testid="repair.desk.ticket.foundIt"
              />
            ) : null}
          </div>
        ) : null}
        {bar.length === 0 ? null : (
          <PaneActions>
            {bar.map((move, index) => (
              <Button
                key={move.key}
                label={move.label}
                aria-label={move.name}
                icon={TICKET_MOVE_ICON[move.key]}
                variant={index === 0 && filled ? 'primary' : 'secondary'}
                onClick={move.run}
                busy={index === 0 && main?.kind === 'action' && runner.busy}
                disabled={runner.busy}
                data-testid={move.testId}
              />
            ))}
          </PaneActions>
        )}
        {banner}
      </header>
    );
  }

  /** The filled step that is not one of the servisan's own: an answer, or money changing hands. */
  function mainMove(one: Exclude<TicketMainStep, { readonly kind: 'action' }>): PaneMove {
    const open = (then: Step): (() => void) => {
      return () => {
        setDone(null);
        setStep(then);
      };
    };
    switch (one.kind) {
      case 'answer':
        return {
          key: 'answer',
          label: tn('repair.approval.answer'),
          testId: 'repair.desk.ticket.action.answer',
          run: open({ kind: 'approval', requestId: one.request.id }),
        };
      case 'refund':
        return {
          key: 'refund',
          label: tm('money.refund.title'),
          testId: 'repair.desk.ticket.refund',
          run: open({ kind: 'refund' }),
        };
      case 'receive':
        return {
          key: 'receive',
          label: tm('money.kas.receive'),
          testId: 'repair.desk.ticket.receive',
          run:
            debt === null ? () => setDone(null) : open({ kind: 'receive', balance: debt.balance }),
        };
    }
  }

  function renderBody(row: TicketDetailRow): React.JSX.Element {
    const reminded = row.location === 'in_store' ? reminderSummary(row.events, row.readyAt) : null;
    const wait = waitingFact(row, can.intake);
    const messages = messagesFact(row, sendsMessages, can.intake);
    // The phone's name reads as one; its colour is a line of its own, as on the phone.
    const device = [row.deviceBrand, row.deviceModel].filter((s) => s !== '').join(' ');
    const finals = finalActions(actions, 'page');
    const outside = outsideFact(row, now());
    const theirs = forStoreFact(row);
    const risks = agreedRisks(row);
    const damage = shopDamage(row);
    return (
      <>
        {closedThere === null ? null : (
          <div data-testid="repair.desk.ticket.closedThere">
            <Banner tone="warning" message={closedThere} />
          </div>
        )}
        {row.failedMessage === null ? null : (
          <Banner
            tone="warning"
            message={failedMessageNote(row.failedMessage)}
            action={
              untold === null ? undefined : row.failedMessage === 'unreachable' ? (
                <Button
                  label={tn('repair.messages.called')}
                  size="sm"
                  onClick={() => recordMessage(untold, row.id)}
                  disabled={runner.busy}
                  data-testid="repair.desk.ticket.called"
                />
              ) : (
                <Button
                  label={tn(MESSAGE_ACTION_KEY[untold])}
                  size="sm"
                  icon={MessageCircle}
                  onClick={() => sendMessage(untold, row)}
                  disabled={runner.busy}
                  data-testid="repair.desk.ticket.tell"
                />
              )
            }
          />
        )}

        {/* Where the phone is comes before what is wrong with it: it is not on the shelf. */}
        {outside === null ? null : (
          <FactGrid>
            <Fact
              label={outside.label}
              value={
                <>
                  {outside.who}
                  {outside.lines.map((line) => (
                    <span key={line} className="block text-small font-normal text-text-muted">
                      {line}
                    </span>
                  ))}
                </>
              }
              wide
              testId="repair.desk.ticket.outside"
            />
          </FactGrid>
        )}
        {theirs === null ? null : (
          <FactGrid>
            <Fact
              label={theirs.label}
              value={theirs.value}
              wide
              testId="repair.desk.ticket.forStore"
            />
          </FactGrid>
        )}
        {outsideJobs.length === 0 ? null : (
          <FactGrid>
            {outsideJobs.map((one, index) => (
              <Fact
                key={one.job.id}
                label={tn('repair.outside.cost.title')}
                value={
                  <>
                    {one.value}
                    <span className="block text-small font-normal text-text-muted">{one.from}</span>
                    {one.paid === null ? null : (
                      <span
                        className={`block text-small ${
                          one.paid.warns
                            ? 'font-semibold text-warning'
                            : 'font-normal text-text-muted'
                        }`}
                      >
                        {one.paid.text}
                      </span>
                    )}
                  </>
                }
                action={
                  <span className="flex items-center gap-2">
                    {one.priceLabel === null ? null : (
                      <Button
                        label={one.priceLabel}
                        aria-label={tn('repair.outside.cost.title')}
                        variant="text"
                        size="sm"
                        edge={one.pays === null || onRecordCost === undefined ? 'end' : undefined}
                        onClick={() => setStep({ kind: 'outsidePrice', job: one.job })}
                        data-testid={`repair.desk.ticket.outsideJob.${String(index)}.price`}
                      />
                    )}
                    {one.pays === null || onRecordCost === undefined ? null : (
                      <Button
                        label={tn('repair.outside.pay')}
                        size="sm"
                        onClick={() => {
                          if (one.pays !== null) onRecordCost(one.pays);
                        }}
                        data-testid={`repair.desk.ticket.outsideJob.${String(index)}.pay`}
                      />
                    )}
                  </span>
                }
                wide
                testId={`repair.desk.ticket.outsideJob.${String(index)}`}
              />
            ))}
          </FactGrid>
        )}

        <div className="flex items-start gap-4 rounded-sm bg-surface-alt px-4 py-3">
          <CatalogPhoto brand={row.deviceBrand} model={row.deviceModel} />
          <div className="min-w-0">
            <p
              className="text-body font-semibold text-text"
              data-testid="repair.desk.ticket.device"
            >
              {device}
            </p>
            {row.deviceColor === '' ? null : (
              <p className="text-small text-text-muted">{row.deviceColor}</p>
            )}
            <p className="mt-2 text-small text-text-muted">{tn('repair.condition.complaint')}</p>
            <p className="text-body text-text" data-testid="repair.desk.ticket.complaint">
              {row.complaint}
            </p>
          </div>
        </div>

        {query.status === 'ready' ? (
          <ApprovalSection
            rows={query.data.approvals}
            describe={describeRepairApproval}
            onOpen={(request) => {
              setDone(null);
              setStep({ kind: 'approval', requestId: request.id });
            }}
            testId="repair.desk.ticket.approvals"
          />
        ) : null}

        {/* Why it ended comes first: it is what the customer asks at pickup. */}
        {row.outcome === 'cancelled' ? renderOutcomeNote(row) : null}
        <FactGrid>
          {damage === null ? null : (
            <Fact
              label={tn('repair.damage.title')}
              value={
                <>
                  <span className="block">{damage.what}</span>
                  <span className="block font-normal">{damageCostText(damage)}</span>
                  <span className="block text-small font-normal text-text-muted">
                    {damageMeta(damage)}
                  </span>
                </>
              }
              action={contextual('shopDamage', row)}
              wide
              testId="repair.desk.ticket.shopDamage"
            />
          )}
          {risks === null ? null : (
            <Fact
              label={tn('repair.risks.title')}
              value={
                <>
                  <span className="whitespace-pre-line">{risksLines(risks)}</span>
                  <span className="block text-small font-normal text-text-muted">
                    {risksMeta(risks)}
                  </span>
                </>
              }
              action={contextual('agreeRisks', row)}
              wide
              testId="repair.desk.ticket.risks"
            />
          )}
          {renderRepairTypes(row)}
          {renderClaimReason(row)}
          {renderClaimLinks(row)}
          <Fact
            label={tn('repair.ticket.technician')}
            value={technicianLabel(row)}
            action={contextual('assign', row)}
            // Its action ends at the pane's right edge, with every other "Ubah".
            wide
            testId="repair.desk.ticket.technician"
          />
          {wait === null ? null : (
            <Fact
              label={tn('repair.ticket.customer')}
              value={tn(wait.waiting ? 'repair.ticket.waits' : 'repair.ticket.comesBack')}
              action={
                wait.canChange ? (
                  <Tooltip
                    label={tn(wait.waiting ? 'repair.ticket.markLeft' : 'repair.ticket.markWaits')}
                  >
                    <Button
                      label={t('core.action.edit')}
                      aria-label={tn(
                        wait.waiting ? 'repair.ticket.markLeft' : 'repair.ticket.markWaits',
                      )}
                      variant="text"
                      size="sm"
                      className="-my-1"
                      onClick={() => setWaiting(!wait.waiting)}
                      disabled={runner.busy}
                      data-testid="repair.desk.ticket.waiting.change"
                    />
                  </Tooltip>
                ) : undefined
              }
              wide
              testId="repair.desk.ticket.waiting"
            />
          )}
          {messages === null ? null : (
            <Fact
              label={tn('repair.messages.fact')}
              value={tn(messagesAnswerKey(messages.agreed))}
              action={
                messages.canChange ? (
                  <Tooltip
                    label={tn(
                      messages.agreed === true
                        ? 'repair.messages.markNo'
                        : 'repair.messages.markYes',
                    )}
                  >
                    <Button
                      label={t('core.action.edit')}
                      aria-label={tn(
                        messages.agreed === true
                          ? 'repair.messages.markNo'
                          : 'repair.messages.markYes',
                      )}
                      variant="text"
                      size="sm"
                      className="-my-1"
                      onClick={() => setMessagesAgreed(messages.agreed !== true)}
                      disabled={runner.busy}
                      data-testid="repair.desk.ticket.messages.change"
                    />
                  </Tooltip>
                ) : undefined
              }
              wide
              testId="repair.desk.ticket.messages"
            />
          )}
          {awaitedPart(row) === null ? null : (
            <Fact
              label={tn('repair.work.awaitedPart')}
              value={awaitedPart(row)?.name ?? ''}
              wide
              testId="repair.desk.ticket.awaitedPart"
            />
          )}
          {lastCall(row) === null ? null : (
            <Fact
              label={tn('repair.call.lastLabel')}
              value={lastCall(row)}
              wide
              testId="repair.desk.ticket.lastCall"
            />
          )}
          {collectedBy(row) === null ? null : (
            <Fact
              label={tn('repair.ticket.collectedBy')}
              value={collectedBy(row)}
              testId="repair.desk.ticket.collectedBy"
            />
          )}
          {row.outcome === 'cancelled' ||
          (row.estimatedReadyAt === null && !actions.includes('changeReadyBy')) ? null : (
            <Fact
              label={tn('repair.ticket.readyBy')}
              value={
                row.estimatedReadyAt === null
                  ? tn('repair.ready.unknown')
                  : formatDayTime(row.estimatedReadyAt)
              }
              action={contextual('changeReadyBy', row)}
              wide
              testId="repair.desk.ticket.readyBy"
            />
          )}
          {row.outcome === 'cancelled' ? (
            <Fact
              // Once cut, the bill is what the customer pays, as the board's total says.
              label={row.reduced > 0 ? tn('repair.price.billed') : endFeeLabel(row)}
              value={cancelFeeText((row.cancelFee ?? 0) - row.reduced)}
              action={contextual('changeCancelFee', row)}
              wide
              testId="repair.desk.ticket.cancelFeeFact"
            />
          ) : null}
          {row.deviceImei === null ? null : (
            <Fact label={tn('repair.device.imei')} value={row.deviceImei} />
          )}
          {row.devicePasscode === null ? null : <Passcode value={row.devicePasscode} />}
        </FactGrid>
        {row.outcome === 'cancelled' ? null : renderOutcomeNote(row, '-mt-4')}
        {reminded === null ? null : (
          // Who told the customer their phone waits, and when: so nobody messages them twice a day.
          <p className="-mt-4 text-small text-text-muted" data-testid="repair.desk.ticket.reminded">
            {remindedLine(reminded)}
          </p>
        )}

        <CustomerReplies
          key={row.id}
          replies={replies}
          priceWaits={priceWaits}
          testId="repair.desk.ticket.replies"
        />
        {renderNotes(row)}
        {renderPrice(row)}
        <WrongGradeSection
          ticket={row}
          now={now}
          runner={runner}
          onChecked={setDone}
          testId="repair.desk.ticket.wrongGrade"
        />
        {renderParts(row)}
        <TicketPhotos ticket={row} />
        <TicketVideoSection ticket={row} runner={runner} testId="repair.desk.ticket.video" />
        {renderCondition(row)}
        <DeviceSpecs brand={row.deviceBrand} model={row.deviceModel} repairs={can.work} />

        <PhoneRepairs
          ticket={row}
          onOpenTicket={onOpenTicket}
          testId="repair.desk.ticket.phoneRepairs"
        />
        <PastRepairs
          customerId={row.customerId}
          ticketId={row.id}
          imei={row.deviceImei}
          onOpenTicket={onOpenTicket}
          testId="repair.desk.ticket.pastRepairs"
        />

        <Section title={tn('repair.ticket.history')} testId="repair.desk.ticket.history">
          <Timeline entries={[...row.events].reverse().map(historyEntry)} />
        </Section>

        {finals.length === 0 ? null : (
          <div className="flex flex-col items-center gap-1 border-t border-border pt-6">
            {/* Kept apart and centred at the end as one group, as on the phone: final for the
                repair, or taking a handover back, so it never reads as the next step. */}
            {finals.map((action) => (
              <Button
                key={action}
                label={label(action)}
                icon={TICKET_MOVE_ICON[action]}
                variant="dangerText"
                onClick={() => perform(action, row)}
                disabled={runner.busy}
                data-testid={`repair.desk.ticket.action.${action}`}
              />
            ))}
          </div>
        )}
      </>
    );
  }

  function renderPrice(row: TicketDetailRow): React.JSX.Element {
    const pending = waitingDecisions(row.quoteLines);
    const adds = waitingAmount(row.quoteLines);
    const deciding = actions.includes('decidePrice');
    const notCharged = repairNotCharged(row);
    const moneyActions = ticketMoneyActions(row, runtime.hasPermission);
    return (
      <Section
        title={tn('repair.ticket.price')}
        action={contextual('changePrice', row) ?? contextual('proposePrice', row)}
        testId="repair.desk.ticket.price"
      >
        <div className="flex flex-col">
          {row.quoteLines.map((line) => {
            const counted = line.status === 'intake' || line.status === 'applied';
            const corrected = correctedFrom(line);
            return (
              <div
                key={line.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-border py-2 last:border-b-0"
                data-testid={`repair.desk.ticket.line.${line.id}`}
              >
                <div className="min-w-0">
                  <p className={counted ? 'text-body text-text' : 'text-body text-text-muted'}>
                    {line.description}
                  </p>
                  <p className="text-small text-text-muted">
                    {tn(PRICE_KIND_KEY[line.kind])}
                    {line.status === 'intake' ? null : (
                      <span className={lineWaits(line, row) ? 'text-warning' : undefined}>
                        {' · '}
                        {lineCaption(line, row)}
                      </span>
                    )}
                  </p>
                  {corrected === null ? null : (
                    <p
                      className="tabular text-small text-text-muted"
                      data-testid={`repair.desk.ticket.line.${line.id}.corrected`}
                    >
                      {corrected}
                    </p>
                  )}
                  {deciding && pending.length > 1 && pending.includes(line) ? (
                    <Button
                      label={tn('repair.action.decidePrice')}
                      variant="text"
                      size="sm"
                      className="-ml-2"
                      disabled={runner.busy}
                      onClick={() => setStep({ kind: 'proposal', lineId: line.id, line })}
                    />
                  ) : null}
                </div>
                <p
                  className={`tabular text-body ${counted ? 'text-text' : 'text-text-muted'} ${line.status === 'declined' ? 'line-through' : ''}`}
                >
                  {formatMoney(line.amount)}
                </p>
              </div>
            );
          })}
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t-2 border-text pt-3">
          <p
            className={
              notCharged
                ? 'text-small text-text-muted line-through'
                : 'text-body font-semibold text-text'
            }
          >
            {tn('repair.price.total')}
          </p>
          <p
            className={`tabular ${notCharged ? 'text-small text-text-muted line-through' : 'text-title font-bold text-text'}`}
            data-testid="repair.desk.ticket.total"
          >
            <RollingText value={row.quoteTotal}>{formatMoney(row.quoteTotal)}</RollingText>
          </p>
        </div>
        {row.outcome === 'cancelled' && row.location !== 'lost' ? (
          // The repair price stays as quiet history; the number that leads is what the customer
          // owes, the same fee the board and the handover show (Rp 0 when none was set).
          <div className="flex items-baseline justify-between gap-4">
            <p className="text-body font-semibold text-text">{endFeeLabel(row)}</p>
            <p
              className="tabular text-title font-bold text-text"
              data-testid="repair.desk.ticket.cancelFee"
            >
              {cancelFeeText(row.cancelFee ?? 0)}
            </p>
          </div>
        ) : null}
        {notCharged ? (
          <p className="text-small text-text-muted">{tn('repair.price.notCharged')}</p>
        ) : null}
        <DownPaymentLines
          total={amountOwed(row)}
          balance={ticketBalance(row)}
          reduced={row.reduced}
          downPayment={row.downPayment}
          paidLabel={paidLabelKey(row)}
          returned={row.location !== 'in_store'}
          offer={downPaymentActions(row, can)}
          correctLabel={tn(downPaymentTitleKey('correct', can.correctDownPayment))}
          disabled={runner.busy}
          onAction={(mode) => {
            setDone(null);
            setStep({ kind: 'downPayment', mode });
          }}
        />
        {debt === null ? null : (
          <p
            className={`text-small ${debt.overdue ? 'text-danger' : 'text-text-muted'}`}
            data-testid="repair.desk.ticket.debt"
          >
            {debt.detail}
          </p>
        )}
        {moneyActions.reduce ? (
          <div className="-mr-2 flex justify-end">
            <Button
              label={tm('money.reduce.action')}
              variant="text"
              size="sm"
              onClick={() => {
                setDone(null);
                setStep({ kind: 'reduce' });
              }}
              disabled={runner.busy}
              data-testid="repair.desk.ticket.reduce"
            />
          </div>
        ) : null}
        {!deciding || adds === null ? null : (
          <p className="flex items-center gap-1 text-small font-semibold text-warning">
            <TriangleAlert size={14} aria-hidden />
            {tn('repair.price.pendingTotal', {
              amount: formatMoney(adds),
            })}
          </p>
        )}
      </Section>
    );
  }

  function renderCondition(row: TicketDetailRow): React.JSX.Element | null {
    const issues = row.checklist.filter((check) => check.state === 'issue');
    const fine = row.checklist.filter((check) => check.state === 'ok');
    if (row.checklist.length === 0 && row.peripherals.length === 0 && row.intakeNotes === '')
      return null;
    return (
      <Section title={tn('repair.intake.step.condition')} testId="repair.desk.ticket.condition">
        <div className="flex flex-col gap-3">
          {issues.length === 0 ? null : (
            <ChipGroup label={tn('repair.condition.issues')}>
              {issues.map((check) => (
                <Chip
                  key={check.item}
                  label={optionLabel('checks', { id: check.item, label: check.label })}
                  icon={TriangleAlert}
                  tone="warning"
                />
              ))}
            </ChipGroup>
          )}
          {fine.length === 0 ? null : (
            <ChipGroup label={tn('repair.desk.checksOk')}>
              {fine.map((check) => (
                <Chip
                  key={check.item}
                  label={optionLabel('checks', { id: check.item, label: check.label })}
                  icon={Check}
                />
              ))}
            </ChipGroup>
          )}
          {row.peripherals.length === 0 ? null : (
            <ChipGroup label={tn('repair.condition.peripherals')}>
              {row.peripherals.map(({ item, label: name }) => (
                <Chip
                  key={item}
                  label={optionLabel('accessories', { id: item, label: name })}
                  icon={Check}
                />
              ))}
            </ChipGroup>
          )}
          {row.intakeNotes === '' ? null : (
            <div>
              <p className="text-small text-text-muted">{tn('repair.condition.notesLabel')}</p>
              <p className="text-body text-text">{row.intakeNotes}</p>
            </div>
          )}
        </div>
      </Section>
    );
  }

  /** The last note on it; a cancel's is its reason, with who cancelled it and when. */
  function renderOutcomeNote(row: TicketDetailRow, className?: string): React.JSX.Element | null {
    return outcomeText(row) === null ? null : (
      <div className={className} data-testid="repair.desk.ticket.note">
        <p className="text-small text-text-muted">{outcomeTextLabel(row)}</p>
        <p className="text-body text-text">{outcomeText(row)}</p>
        {row.outcome === 'cancelled' && row.cancelledAt !== null ? (
          <p className="text-small text-text-muted">
            {joinFactsWhole([
              ...(row.cancelledByName === null ? [] : [row.cancelledByName]),
              formatDayTime(row.cancelledAt),
            ])}
          </p>
        ) : null}
      </div>
    );
  }

  /** What is being repaired and each type's warranty (the phone's ticket shows the same). */
  function renderRepairTypes(row: TicketDetailRow): React.JSX.Element | null {
    const editable = canSetRepairTypes(row, can);
    if (row.repairTypes.length === 0 && !editable) return null;
    return (
      <Fact
        label={tn('repair.repairTypes.title')}
        value={
          row.repairTypes.length === 0
            ? tn('repair.repairTypes.none')
            : repairTypeLines(row).map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))
        }
        action={
          editable ? (
            <Button
              label={tn(
                row.repairTypes.length === 0
                  ? 'repair.repairTypes.choose'
                  : 'repair.repairTypes.change',
              )}
              aria-label={tn('repair.repairTypes.title')}
              variant="text"
              size="sm"
              onClick={() => {
                setDone(null);
                setStep({ kind: 'repairTypes' });
              }}
              disabled={runner.busy}
              data-testid="repair.desk.ticket.action.repairTypes"
            />
          ) : null
        }
        wide
        testId="repair.desk.ticket.repairTypes"
      />
    );
  }

  /** Why a finished claim's phone came back (the phone's ticket shows the same). */
  function renderClaimReason(row: TicketDetailRow): React.ReactNode {
    const reason = claimReasonOf(row.outcome, row.events);
    const editable = canChangeClaimReason(row, can);
    if (reason === null && !editable) return null;
    return (
      <Fact
        label={tn('repair.claimReason.title')}
        value={reason === null ? tn('repair.claimReason.empty') : claimReasonLabel(reason)}
        action={
          editable ? (
            <Button
              label={tn(
                reason === null ? 'repair.claimReason.choose' : 'repair.claimReason.change',
              )}
              aria-label={tn('repair.claimReason.title')}
              variant="text"
              size="sm"
              onClick={() => {
                setDone(null);
                setStep({ kind: 'claimReason' });
              }}
              disabled={runner.busy}
              data-testid="repair.desk.ticket.action.claimReason"
            />
          ) : null
        }
        wide
        testId="repair.desk.ticket.claimReason"
      />
    );
  }

  /**
   * The servisan a claim is on, with the warranty the claim runs under, or the claims on this one,
   * each a click away (the phone's ticket shows the same).
   */
  function renderClaimLinks(row: TicketDetailRow): React.ReactNode {
    const { claimOf } = row;
    const links = [
      ...(claimOf === null
        ? []
        : [
            {
              id: claimOf.id,
              number: claimOf.ticketNumber,
              lines: claimOf.repairTypes.map((type) =>
                warrantyLine(type, claimOf.returnedAt, true),
              ),
              key: 'of' as const,
            },
          ]),
      ...row.claims.map((claim) => ({
        id: claim.id,
        number: claim.ticketNumber,
        lines: [],
        key: 'claims' as const,
      })),
    ];
    return links.map((link) => (
      <Fact
        key={link.id}
        label={tn(`repair.warrantyClaim.${link.key}`)}
        value={[link.number, ...link.lines].map((line) => (
          <span key={line} className="block">
            {line}
          </span>
        ))}
        action={
          onOpenTicket === undefined ? null : (
            <Button
              label={tn('repair.warrantyClaim.open')}
              aria-label={`${tn(`repair.warrantyClaim.${link.key}`)} ${link.number}`}
              variant="text"
              size="sm"
              onClick={() => onOpenTicket(link.id)}
              data-testid={`repair.desk.ticket.claimLink.${link.id}`}
            />
          )
        }
        wide
        testId="repair.desk.ticket.claimLink"
      />
    ));
  }

  /** The parts taken for it: the store's own record, never on the bill. */
  function renderParts(row: TicketDetailRow): React.JSX.Element | null {
    const inventory = runtime.inventory;
    if (inventory === undefined || !inventory.hasPermission(INVENTORY_PERMISSION.read)) return null;
    const donor = donorPhone(row);
    return (
      <InventoryRuntimeProvider runtime={inventory}>
        <UsedPartsSection
          use={partUse(row)}
          device={{ brand: row.deviceBrand, model: row.deviceModel }}
          editable={canUseParts(row, runtime.userId, inventory.hasPermission)}
          takeable={
            !takePartIsCorrection(row) && canTakeParts(row, runtime.userId, inventory.hasPermission)
          }
          flagUnreturned={row.outcome === 'cancelled'}
          onDone={setDone}
          onOpenPart={onOpenPart}
          testId="repair.desk.ticket.parts"
        />
        {donor === null ? null : (
          <PartsFromPhoneSection
            phone={donor}
            device={{ brand: row.deviceBrand, model: row.deviceModel }}
            onDone={setDone}
            testId="repair.desk.ticket.fromPhone"
          />
        )}
      </InventoryRuntimeProvider>
    );
  }

  function renderStep(row: TicketDetailRow): React.JSX.Element | null {
    const common = { ticketId, stale, onClose: closeStep };
    const correction = priceToCorrect(row.quoteLines);
    const offer = choicesOpen(row) ? () => setStep({ kind: 'offerPrices' }) : null;
    switch (step.kind) {
      case 'none':
        return null;
      case 'approval': {
        const request =
          query.status === 'ready'
            ? query.data.approvals.find((candidate) => candidate.id === step.requestId)
            : undefined;
        if (request === undefined) return null;
        return (
          <ApprovalDialog
            port={runtime.approvals}
            request={request}
            description={describeRepairApproval(request)}
            onClose={closeStep}
            onDone={(notice) => {
              closeStep();
              setDone(notice);
            }}
            testId="repair.desk.approval"
          />
        );
      }
      case 'before':
      case 'after':
        return (
          <WorkPhotosDialog
            {...common}
            stage={step.kind}
            claimOf={row.claimOfTicketId}
            onDone={() => {
              closeStep();
              if (step.kind === 'after')
                changed(tn(repairedDoneKey(row)), 'repair.marked_repaired');
              else changed(tn('repair.done.start'), 'repair.work_started');
            }}
          />
        );
      case 'markUnrepairable':
        return (
          <UnrepairableDialog
            {...common}
            ticket={row}
            onDone={() => finishStep('repair.done.unrepairable')}
          />
        );
      case 'sendOut':
        return <SendDeviceOutDialog {...common} onDone={() => finishStep('repair.outside.sent')} />;
      case 'takeBack':
        return (
          <TakeDeviceBackDialog
            {...common}
            from={outsideFrom(row)}
            storeJob={row.storeJob}
            onDone={() => finishStep('repair.outside.back')}
          />
        );
      case 'outsidePrice':
        return (
          <OutsidePriceDialog
            {...common}
            job={step.job}
            onDone={() => finishStep('repair.outside.costSaved')}
          />
        );
      case 'waitForParts':
        return (
          <WaitForPartsDialog
            {...common}
            device={
              row === undefined ? undefined : { brand: row.deviceBrand, model: row.deviceModel }
            }
            onDone={() => {
              closeStep();
              changed(tn('repair.done.waitForParts'), 'repair.work_paused');
            }}
          />
        );
      case 'cancel':
        return (
          <CancelDialog
            {...common}
            finished={finishedRepair(row)}
            workStarted={row.workStarted}
            price={row.quoteTotal}
            claimOf={row.claimOfTicketId}
            downPayment={row.downPayment ?? 0}
            discounted={discountsStanding(row.quoteLines)}
            onDone={() => finishStep(undefined)}
            onAsked={asked}
          />
        );
      case 'markLost':
        return (
          <MarkLostDialog
            {...common}
            facts={{ downPayment: row.downPayment, outside: lostOutsideNote(row) }}
            onDone={() => finishStep('repair.lost.done')}
          />
        );
      case 'reopenCancelled':
        return (
          <ReopenCancelledDialog
            ticket={row}
            stale={stale}
            onClose={closeStep}
            onDone={() => finishStep('repair.reopen.done')}
          />
        );
      case 'undoHandover':
        return (
          <UndoHandoverDialog
            {...common}
            onDone={() => finishStep('repair.done.handoverUndone')}
            onAsked={asked}
          />
        );
      case 'release':
        return (
          <ReleaseDeviceDialog
            {...common}
            waited={limitDays === null ? null : uncollectedDays(row, limitDays, now())}
            onDone={() =>
              finishStep(
                limitDays === null || uncollectedDays(row, limitDays, now()) === null
                  ? 'repair.done.givenToShop'
                  : 'repair.release.done',
              )
            }
          />
        );
      case 'changeReadyBy':
        return (
          <ChangeReadyByDialog
            stale={stale}
            onClose={closeStep}
            ticket={row}
            now={now}
            onDone={(moved, tell) => {
              closeStep();
              if (tell) sendMessage('readyBy', moved);
              setDone(readyByDone(moved, now()));
            }}
          />
        );
      case 'shopDamage':
        return (
          <ShopDamageDialog
            stale={stale}
            onClose={closeStep}
            ticket={row}
            onDone={() => finishStep('repair.done.shopDamage')}
          />
        );
      case 'agreeRisks':
        return (
          <AgreeRisksDialog
            stale={stale}
            onClose={closeStep}
            ticket={row}
            onDone={() => finishStep('repair.done.risksAgreed')}
          />
        );
      case 'addNote':
        return <AddNoteDialog {...common} onDone={() => finishStep('repair.done.noteAdded')} />;
      case 'logCall':
        return (
          <LogCallDialog
            {...common}
            phones={phonesOf(row)}
            onDone={() => finishStep('repair.done.callLogged')}
          />
        );
      case 'changeCancelFee':
        return (
          <ChangeCancelFeeDialog
            {...common}
            ticket={row}
            onAsked={asked}
            current={(row.cancelFee ?? 0) - row.reduced}
            paid={row.downPayment ?? 0}
            onDone={() => finishStep('repair.done.cancelFeeChanged')}
          />
        );
      case 'correctDetails':
        return (
          <CorrectDetailsDialog
            stale={stale}
            onClose={closeStep}
            ticket={row}
            onDone={() => finishStep('repair.done.corrected')}
          />
        );
      case 'assign':
        return (
          <AssignDialog
            {...common}
            currentTechnicianId={row.technicianId}
            repairTypes={row.repairTypes.map((type) => type.item)}
            now={now()}
            onDone={() => {
              closeStep();
              changed(tn('repair.done.assigned'), 'repair.technician_assigned');
            }}
          />
        );
      case 'changePrice':
        return (
          <PriceChangeDialog
            {...common}
            mode="change"
            onCorrect={correction === null ? null : () => setStep(correction)}
            onOffer={offer}
            discounted={discountsStanding(row.quoteLines)}
            total={row.quoteTotal}
            onDone={finishStep}
            onAsked={asked}
            onReduce={(suggested) => setStep({ kind: 'reduce', suggested })}
          />
        );
      case 'proposePrice':
        return (
          <PriceChangeDialog
            {...common}
            mode="propose"
            onOffer={offer}
            discounted={discountsStanding(row.quoteLines)}
            total={row.quoteTotal}
            onDone={finishStep}
            onReduce={(suggested) => setStep({ kind: 'reduce', suggested })}
          />
        );
      case 'offerPrices':
        return (
          <OfferPricesDialog {...common} onDone={() => finishStep('repair.done.choicesOffered')} />
        );
      case 'pickPrice':
        return (
          <PriceToCorrectDialog
            {...common}
            lines={row.quoteLines.filter(correctableLine)}
            onPick={(line) =>
              setStep({ kind: 'correctPrice', lineId: line.id, was: line.amount, line })
            }
          />
        );
      case 'correctPrice':
        return (
          <PriceCorrectionDialog
            {...common}
            line={step.line}
            discounted={discountsStanding(row.quoteLines)}
            total={row.quoteTotal}
            onDone={() => finishStep('repair.done.priceCorrected')}
            onAsked={asked}
            onReduce={(suggested) => setStep({ kind: 'reduce', suggested })}
          />
        );
      case 'proposal':
        if (step.line.choiceId !== null) {
          return (
            <PickPriceDialog
              {...common}
              choices={choicesWith(step.line, row.quoteLines)}
              total={row.quoteTotal}
              onDone={(said) => {
                closeStep();
                setDone(said);
              }}
            />
          );
        }
        return (
          <ProposalDialog
            {...common}
            line={row.quoteLines.find((line) => line.id === step.lineId) ?? step.line}
            total={row.quoteTotal}
            onDone={() => finishStep(undefined)}
          />
        );
      case 'downPayment':
        return (
          <DownPaymentDialog
            {...common}
            customerId={row.customerId}
            mode={step.mode}
            current={row.downPayment}
            total={amountOwed(row)}
            onDone={() => finishStep('repair.done.downPayment')}
            onAsked={asked}
          />
        );
      case 'repairTypes':
        return (
          <RepairTypesDialog
            {...common}
            current={row.repairTypes}
            onDone={() =>
              step.then === undefined
                ? finishStep('repair.done.repairTypes')
                : setStep({ kind: step.then })
            }
            onSkip={
              step.then === undefined
                ? undefined
                : () => {
                    if (step.then !== undefined) setStep({ kind: step.then });
                  }
            }
          />
        );
      case 'claimReason':
        return (
          <ClaimReasonDialog
            {...common}
            claimOf={row.claimOfTicketId}
            current={claimReasonOf(row.outcome, row.events)}
            onDone={() => finishStep('repair.done.claimReasonChanged')}
          />
        );
      case 'refund':
      case 'reduce': {
        const props = {
          target: ticketMoneyTarget(row),
          onClose: closeStep,
          onDone: () =>
            finishStep(step.kind === 'refund' ? 'repair.done.refund' : 'repair.done.reduce'),
          onAsked: asked,
        };
        return (
          <MoneyRuntimeProvider runtime={money}>
            {step.kind === 'refund' ? (
              <RefundDialog {...props} />
            ) : (
              <ReduceChargeDialog {...props} suggested={step.suggested} />
            )}
          </MoneyRuntimeProvider>
        );
      }
      case 'receive':
        return (
          <MoneyRuntimeProvider runtime={money}>
            <ReceiveDebtDialog
              balances={[step.balance]}
              onDone={() => {
                closeStep();
                setDone(tsales('sales.customerList.paid'));
              }}
              onAsked={asked}
              onClose={closeStep}
            />
          </MoneyRuntimeProvider>
        );
      case 'takePart':
        if (runtime.inventory === undefined) return null;
        return (
          <InventoryRuntimeProvider runtime={runtime.inventory}>
            <TakePartDialog
              use={partUse(row)}
              device={{ brand: row.deviceBrand, model: row.deviceModel }}
              onClose={closeStep}
              onDone={() => {
                closeStep();
                setDone(ti('inventory.done.taken'));
              }}
            />
          </InventoryRuntimeProvider>
        );
      case 'print':
        if (printing === undefined) return null;
        return (
          <PrintDialog
            ticket={row}
            printing={printing}
            onClose={closeStep}
            onDone={() => finishStep('repair.done.printed')}
          />
        );
      case 'handover':
        return (
          <HandoverDialog
            {...common}
            now={now}
            ticket={row}
            customerName={row.customerName}
            onDone={() => {
              finishStep(TICKET_DONE_KEY.handover);
              setPrintNext('returned');
            }}
          />
        );
    }
  }
}

/** The screen lock, hidden until asked so it is not read over a shoulder at the counter. */
/**
 * The phone's screen lock, hidden until asked so it is not read over a shoulder at the counter:
 * the technician needs it to test the phone. A pattern shows its steps and the drawing.
 */
function Passcode({ value }: { readonly value: string }): React.JSX.Element {
  const [shown, setShown] = useState(false);
  const lock = decodeScreenLock(value);
  return (
    <Fact
      label={
        lock.kind === 'unknown'
          ? tn('repair.device.passcodeLabel')
          : `${tn('repair.device.passcodeLabel')} · ${tn(LOCK_KIND_KEY[lock.kind])}`
      }
      value={
        !shown ? (
          <span className="tabular">••••</span>
        ) : lock.kind === 'pattern' ? (
          <span className="flex flex-col gap-2">
            <span className="tabular whitespace-nowrap">{patternSteps(lock.value)}</span>
            <PatternPad
              value={lock.value}
              size={144}
              label={tn('repair.lock.patternLabel')}
              testId="repair.desk.ticket.passcode.pattern"
            />
          </span>
        ) : (
          <span className="tabular">{lock.value}</span>
        )
      }
      testId="repair.desk.ticket.passcode"
      action={
        // Said in words: an eye alone does not say "show the code" to every reader.
        <Button
          variant="text"
          size="sm"
          icon={shown ? EyeOff : Eye}
          label={tn(shown ? 'repair.passcode.hide' : 'repair.passcode.show')}
          aria-pressed={shown}
          onClick={() => setShown((current) => !current)}
          className="self-start"
        />
      }
    />
  );
}

function ChipGroup({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <div>
      <p className="mb-1 text-small text-text-muted">{label}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function TicketPhotos({ ticket }: { readonly ticket: TicketDetailRow }): React.JSX.Element | null {
  const photos = useMemo(() => ticketPhotos(ticket), [ticket]);
  // The open photo by key, so a photo syncing in ahead of it does not swap what is shown.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const found = openKey === null ? -1 : photos.findIndex((photo) => photo.key === openKey);
  const open = found < 0 ? null : found;
  const setOpen = (index: number | null): void =>
    setOpenKey(index === null ? null : (photos[index]?.key ?? null));
  const [saveFailed, setSaveFailed] = useState(false);
  const runtime = useRepairRuntime();
  // Only the open photo is shown full size, so only its state is needed (the tiles resolve their own).
  const openState = usePhotoState(open === null ? null : (photos[open]?.ref ?? null));
  if (photos.length === 0) return null;
  const groups = [...new Set(photos.map((photo) => photo.group))];
  return (
    <Section title={tn('repair.photo.title')} testId="repair.desk.ticket.photos">
      <div className="flex flex-col gap-4">
        {groups.map((group) => (
          <div key={group}>
            <p className="mb-2 text-small text-text-muted">{group}</p>
            <div className="flex flex-wrap gap-3">
              {photos.map((photo, index) =>
                photo.group !== group ? null : (
                  <TicketPhotoTile key={photo.key} photo={photo} onOpen={() => setOpen(index)} />
                ),
              )}
            </div>
          </div>
        ))}
      </div>
      <PhotoViewer
        photos={photos.map((photo, index) => ({
          key: photo.key,
          caption: photo.label,
          group: photo.group,
          state: index === open ? openState : { kind: 'loading' },
        }))}
        index={open}
        onIndexChange={(index) => {
          setSaveFailed(false);
          setOpen(index);
        }}
        onClose={() => {
          setSaveFailed(false);
          setOpen(null);
        }}
        notice={saveFailed ? tn('repair.photo.shareFailed') : null}
        onDownload={
          runtime.sharePhoto === undefined
            ? undefined
            : (photo) => {
                const ref = photos.find((candidate) => candidate.key === photo.key)?.ref;
                if (ref === undefined) return;
                void runtime.sharePhoto?.(ref).then((result) => setSaveFailed(result === 'failed'));
              }
        }
        labels={{
          ...photoLabels(),
          close: t('core.action.close'),
          previous: tn('repair.desk.photoPrevious'),
          next: tn('repair.desk.photoNext'),
          download: tn('repair.desk.photoDownload'),
          position: (index, total) => tn('repair.photo.position', { index, total }),
        }}
      />
    </Section>
  );
}

function TicketPhotoTile({
  photo,
  onOpen,
}: {
  readonly photo: TicketPhoto;
  readonly onOpen: () => void;
}): React.JSX.Element {
  const state = usePhotoState(photo.ref);
  return (
    <PhotoTile
      state={state}
      caption={photo.label}
      labels={photoLabels()}
      openLabel={tn('repair.photo.open')}
      onOpen={onOpen}
      size="sm"
      testId={`repair.desk.ticket.photo.${photo.key}`}
    />
  );
}

/**
 * What was paid up front and what is left, under the total, with recording or changing it beside
 * the figure as the phone offers it.
 */
function DownPaymentLines({
  total,
  balance,
  reduced,
  downPayment,
  paidLabel,
  returned,
  offer: { take, fix },
  correctLabel,
  disabled,
  onAction,
}: {
  /** What is owed, already less `reduced`. */
  readonly total: number;
  /** What `ticketBalance` makes of it; null while there is none to say (a DP is only held). */
  readonly balance: Balance | null;
  /** What an owner took off the bill, shown above what was paid. */
  readonly reduced: number;
  readonly downPayment: number | null;
  readonly paidLabel: RepairKey;
  /** The phone went home: what is left to give back is still owed. */
  readonly returned: boolean;
  readonly offer: DownPaymentOffer;
  /** "Ubah DP", or for the counter, asking an owner to. */
  readonly correctLabel: string;
  readonly disabled: boolean;
  readonly onAction: (mode: DownPaymentMode) => void;
}): React.JSX.Element | null {
  const more =
    take === null ? null : (
      <Button
        label={tn(downPaymentTitleKey(take, false))}
        icon={Plus}
        variant="text"
        size="sm"
        className="-ml-2 self-start"
        onClick={() => onAction(take)}
        disabled={disabled}
        data-testid={`repair.desk.ticket.downPayment.${take}`}
      />
    );
  const paid = downPayment ?? 0;
  const owed = returned && balance?.kind === 'due' && balance.amount > 0;
  if (paid === 0 && reduced === 0 && !owed) return more;
  const paidText = paidRow(paid, paidLabel);
  return (
    <>
      <dl className="flex flex-col gap-1" data-testid="repair.desk.ticket.balance">
        {reduced === 0 ? null : (
          <div className="flex items-center justify-between gap-4 text-body text-text-muted">
            <dt>{tn('repair.price.reduced')}</dt>
            <dd className="tabular" data-testid="repair.desk.ticket.reduced">
              {formatMoney(-reduced)}
            </dd>
          </div>
        )}
        {reduced === 0 ? null : (
          // What the bill is after the cut, so a fee that was cut never reads as what is billed.
          <div className="flex items-center justify-between gap-4 text-body font-semibold text-text">
            <dt>{tn('repair.price.billed')}</dt>
            <dd className="tabular" data-testid="repair.desk.ticket.billed">
              {formatMoney(total)}
            </dd>
          </div>
        )}
        {paid === 0 ? null : (
          <div className="flex items-center justify-between gap-4 text-body text-text-muted">
            <dt className="flex items-center gap-2">
              {paidText.label}
              {fix === 'correct' ? (
                <Tooltip label={correctLabel}>
                  <Button
                    label={tn('repair.downPayment.change')}
                    aria-label={correctLabel}
                    variant="text"
                    size="sm"
                    className="-my-1 -mr-2"
                    onClick={() => onAction('correct')}
                    disabled={disabled}
                    data-testid="repair.desk.ticket.downPayment.correct"
                  />
                </Tooltip>
              ) : null}
            </dt>
            <dd className="tabular" data-testid="repair.desk.ticket.paid">
              <RollingText value={paid}>{paidText.amount}</RollingText>
            </dd>
          </div>
        )}
        {balance === null ? null : (
          <div className="flex justify-between gap-4 text-body font-semibold text-text">
            <dt>{tn(balanceLabelKey(balance.kind, returned))}</dt>
            <dd className="tabular">
              <RollingText value={balance.kind === 'due' ? balance.amount : -balance.amount}>
                {formatMoney(balance.amount)}
              </RollingText>
            </dd>
          </div>
        )}
      </dl>
      {fix === 'kas' ? (
        <p
          className="text-small text-text-muted"
          data-testid="repair.desk.ticket.downPayment.inKas"
        >
          {tn('repair.downPayment.inKas')}
        </p>
      ) : null}
      {more}
    </>
  );
}
