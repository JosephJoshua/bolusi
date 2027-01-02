/**
 * TicketDetail — one repair: who and what, where it stands, the price with its changes, every
 * photo, the history, and the next steps this user may take. Each step that needs input opens its
 * own full-screen step (TicketSteps.tsx); the rest run in place. The rejected-op banner shows here,
 * where the change was made (05-operation-log §8).
 */
import { openLink } from '../../screen-kit/screens/open-link.js';
import {
  formatDayTime,
  formatDayTimeInText,
  formatMoney,
  joinFactsWhole,
  keepCodeWhole,
  keepNumbersWhole,
  t,
} from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  bleedMargins,
  border,
  BottomActions,
  Button,
  Card,
  Chip,
  color,
  Columns,
  InlineAction,
  ListRow,
  numeric,
  PatternLock,
  SyncStatusChip,
  radius,
  RollingText,
  Sheet,
  space,
  Text,
  TextButton,
  Timeline,
  type,
  Rows,
  CoachedView,
} from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import {
  ApprovalSection,
  ApprovalStep,
  type ApprovalSubject,
} from '../../approvals/screens/ApprovalViews.js';
import { ta } from '../../approvals/i18n.js';
import type { ApprovalRow } from '../../approvals/queries.js';
import { describeRepairApproval } from '../approval-copy.js';
import {
  MESSAGE_ACTION_KEY,
  customerMessageUrl,
  type CustomerMessageKind,
} from '../customer-message.js';
import { useRecordCustomerMessage } from '../customer-reminder.js';
import { reminderSummary } from '../reminders.js';
import { CallPhone } from './call-phone.js';
import { decodeScreenLock, patternSteps } from '../screen-lock.js';
import { CustomerReplies } from './CustomerReplies.js';
import { CustomerNoteLine } from './CustomerNote.js';
import { PastRepairs, PhoneRepairs } from './PastRepairs.js';
import { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';
import type { QuoteLineRow, TicketDetailRow } from '../queries.js';
import {
  rejectedCount,
  useRecordHistory,
  type DiscardGuard,
  type StepBack,
} from '../../screen-kit/index.js';

import { tn, type RepairKey } from '../i18n.js';
import {
  endFeeLabel,
  cancelFeeText,
  actionKey,
  downPaymentTitleKey,
  historyEntry,
  LOCK_KIND_KEY,
  PRICE_KIND_KEY,
  optionLabel,
  failedMessageNote,
  messagesAnswerKey,
  remindedLine,
  claimReasonLabel,
  repairTypeLines,
  warrantyLine,
  outcomeText,
  outcomeTextLabel,
  forStoreFact,
  lostOutsideNote,
  outsideFact,
  outsideFrom,
  technicianLabel,
} from '../labels.js';
import {
  correctableLine,
  discountsStanding,
  finishedRepair,
  amountOwed,
  besideFact,
  finalActions,
  canChangeClaimReason,
  canSetRepairTypes,
  canTakeParts,
  donorPhone,
  canUseParts,
  partUse,
  claimIntakeDraft,
  nextPhoneIntakeDraft,
  downPaymentActions,
  type DownPaymentMode,
  paidLabelKey,
  takePartIsCorrection,
  repairNotCharged,
  ticketBalance,
  ticketMoneyActions,
  ticketMoneyTarget,
  endedUnrepaired,
  ticketStatus,
  flagsUncollected,
  flagsMissing,
  checksPhones,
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
import {
  stepBesideCancel,
  ticketMainStep,
  type TicketMainStep,
  useTicketPage,
  waitingCancel,
  waitingKinds,
} from '../ticket-page.js';
import { flaggedMissing } from '../phone-check.js';
import {
  asksRepairTypes,
  type AfterRepairTypes,
  correctedFrom,
  priceToCorrect,
  lineCaption,
  lineWaits,
  openStepStale,
  ticketActionLabel,
  ticketMove,
  ticketPageActions,
  ticketPhotos,
  lastCall,
  ticketNotes,
} from '../ticket-view.js';
import { choicesOpen, choicesWith, waitingAmount, waitingDecisions } from '../price-choices.js';
import {
  ActionErrorBanner,
  DownPaymentRows,
  useStackedRows,
  CatalogPhoto,
  DeviceSpecs,
  Fact,
  FactGrid,
  QueryView,
  Section,
  StatusChip,
  repairStyles,
  type RepairChrome,
} from './parts.js';
import { usePhotoBrowser } from './photos.js';
import { TicketVideoSection } from './video.js';
import {
  useDueReviewLink,
  useHolderLeft,
  useStoreDisplayName,
  useUncollectedLimit,
} from '../runtime.js';
import { ticketMoveSections, type TicketMove } from '../ticket-moves.js';
import { TICKET_MOVE_ICON } from './move-icons.js';
import { PrintStep } from './PrintStep.js';
import { CorrectDetailsStep } from './CorrectDetailsStep.js';
import { tm } from '../../money/i18n.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { ReceiveDebtStep, ReduceChargeStep, RefundStep } from '../../money/screens/KasSteps.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { claimReasonOf } from '../claim-reason.js';
import type { CostPrefill, NamedBalance } from '../../money/kas.js';
import { tsales } from '../../sales/i18n.js';
import { useTicketDebt } from '../ticket-debt.js';
import type { OutsideJob } from '../outside-jobs.js';
import { useOutsideJobs } from '../outside-pay.js';
import { ti } from '../../inventory/i18n.js';
import type { UsedPartRow } from '../../inventory/queries.js';
import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import { awaitedPart } from '../awaited-part.js';
import { PartsFromPhoneSection, TakeFromPhoneStep } from '../../inventory/screens/FromPhone.js';
import { PutBackStep, TakePartStep, UsedPartsSection } from '../../inventory/screens/UsedParts.js';
import { WrongGradeSection } from './WrongGradeSection.js';
import {
  AssignStep,
  CancelStep,
  UndoHandoverStep,
  ReleaseDeviceStep,
  SendDeviceOutStep,
  TakeDeviceBackStep,
  OutsidePriceStep,
  MarkLostStep,
  ReopenCancelledStep,
  ChangeCancelFeeStep,
  DownPaymentStep,
  WaitForPartsStep,
  PriceChangeStep,
  PriceCorrectionStep,
  PriceToCorrectStep,
  OfferPricesStep,
  PickPriceStep,
  ProposalStep,
  ClaimReasonStep,
  RepairTypesStep,
  UnrepairableStep,
  WorkPhotosStep,
  AddNoteStep,
  LogCallStep,
  ChangeReadyByStep,
} from './TicketSteps.js';
import { agreedRisks, risksLines, risksMeta } from '../agreed-risks.js';
import { CUSTOMER_RECORD_KIND } from '../everywhere.js';
import { damageCostText, damageMeta, shopDamage } from '../shop-damage.js';
import { AgreeRisksStep } from './AgreedRisks.js';
import { ShopDamageStep } from './ShopDamage.js';
import { RecordName } from '../../screen-kit/screens/record-name.js';

/** The open step, if any. A proposal keeps the line as it was opened, for when no fresher read is at hand. */
type Step =
  | { readonly kind: 'none' }
  | {
      readonly kind: Exclude<
        TicketStep['kind'],
        'proposal' | 'correctPrice' | 'handover' | 'correctDetails' | 'logCall'
      >;
    }
  /** The number that was rung. */
  | { readonly kind: 'logCall'; readonly phone: string }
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
  /** The servisan as it read when the correction opened: the form starts from it. */
  | { readonly kind: 'correctDetails'; readonly ticket: TicketDetailRow }
  | { readonly kind: 'downPayment'; readonly mode: DownPaymentMode }
  /** `then`: the step that asked for them first. */
  | { readonly kind: 'repairTypes'; readonly then?: AfterRepairTypes }
  | { readonly kind: 'claimReason' }
  | { readonly kind: 'outsidePrice'; readonly job: OutsideJob }
  | { readonly kind: 'print' }
  | { readonly kind: 'takePart' }
  | { readonly kind: 'takeFromPhone' }
  | { readonly kind: 'putBackPart'; readonly part: UsedPartRow }
  | { readonly kind: 'approval'; readonly requestId: string }
  | { readonly kind: 'refund' }
  | { readonly kind: 'reduce'; readonly suggested?: number }
  /** Kas's payment step, on what was owed when it was opened. */
  | { readonly kind: 'receive'; readonly balance: NamedBalance };

export interface TicketDetailProps {
  readonly ticketId: string;
  /**
   * Just opened by an intake or handed over: opens on its slip, as the customer is still at the
   * counter. Read once, when the screen opens.
   */
  readonly printFirst?: boolean | undefined;
  /** Opened from Perlu dicek on one of its requests: opens on that request's answer. Read once. */
  readonly answerRequestId?: string | undefined;
  readonly chrome: RepairChrome;
  /** The clock a phone's wait is counted against (phones not collected). */
  readonly now: () => number;
  readonly onBack: () => void;
  /** Beside the board on a tablet there is nothing to go back to: the board is already in view. */
  readonly hideBack?: boolean | undefined;
  /** It was opened just now by an intake: its number lands like a stamp once it shows. */
  readonly justOpened?: boolean | undefined;
  readonly onHandover: (ticketId: string) => void;
  readonly onOpenSyncStatus: () => void;
  /** Starts an intake from this servisan (a warranty claim, the customer's next phone); without it neither is offered. */
  readonly onStartClaim?: ((draft: IntakeDraft) => void) | undefined;
  /** Opens a linked servisan: the one a claim is on, or a claim on this one. */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  /** Opens a part taken for it on its Barang page; without it the part's name only reads. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  /** Opens Kas's store-cost form filled in, to pay an outside technician; without it, no button. */
  readonly onRecordCost?: ((prefill: CostPrefill) => void) | undefined;
  /** Hardware back closes an open step back to the ticket before it leaves the ticket. */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  /** Leaving the surface (header sync chip, lock) asks the open step first, like back does. */
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

/** A move as the bar and "Lainnya" offer it. */
interface SheetMove {
  readonly key: TicketMove;
  readonly label: string;
  readonly onPress: () => void;
  /** Puts something right after the fact (money back, a part taken late): never leads the bar. */
  readonly correction?: true;
}

export function TicketDetail({
  ticketId,
  printFirst = false,
  answerRequestId,
  chrome,
  now,
  onBack,
  hideBack = false,
  justOpened = false,
  onHandover,
  onOpenSyncStatus,
  onStartClaim,
  onOpenTicket,
  onOpenPart,
  onRecordCost,
  onRegisterStepBack,
  onRegisterDiscardGuard,
  testID = 'repair.ticket',
}: TicketDetailProps): React.JSX.Element {
  const openHistory = useRecordHistory();
  const stackedRows = useStackedRows();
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
  } = useTicketPage(ticketId, 'ticket');
  const outsideJobs = useOutsideJobs(ticket);
  const debt = useTicketDebt(ticket, now);
  const [step, setStep] = useState<Step>(() =>
    answerRequestId !== undefined
      ? { kind: 'approval', requestId: answerRequestId }
      : printFirst && runtime.printing !== undefined
        ? { kind: 'print' }
        : { kind: 'none' },
  );
  const [passcodeShown, setPasscodeShown] = useState(false);
  const [messageFailed, setMessageFailed] = useState(false);
  const storeName = useStoreDisplayName();
  const uncollectedLimit = useUncollectedLimit();
  const reviewLink = useDueReviewLink(ticketId, now());
  const holderLeft = useHolderLeft(ticket?.technicianId ?? null);
  const limitDays = uncollectedLimit.status === 'ready' ? uncollectedLimit.data.days : null;
  // An open step holding photos asks before it is dropped (header back, hardware back).
  const stepGuardRef = useRef<DiscardGuard | null>(null);
  const registerStepGuard = useCallback((guard: DiscardGuard | null): void => {
    stepGuardRef.current = guard;
  }, []);

  const photos = usePhotoBrowser(
    useMemo(() => (ticket === undefined ? [] : ticketPhotos(ticket)), [ticket]),
    `${testID}.photos`,
  );
  const photosBack = useRef(photos.back);
  photosBack.current = photos.back;
  // The rarer moves ("Lainnya") open in a sheet; back closes it like the photo sheet.
  const [moreOpen, setMoreOpen] = useState(false);
  const moreBack = useRef(moreOpen);
  moreBack.current = moreOpen;
  const rejected =
    query.status === 'ready' ? rejectedCount(query.data.statuses[ticketId] ?? []) : 0;
  const unsynced = useMemo(
    () =>
      query.status === 'ready'
        ? (query.data.statuses[ticketId] ?? []).filter((status) => status === 'local')
        : [],
    [query, ticketId],
  );
  const closeStep = (): void => setStep({ kind: 'none' });
  /** On to the step that asked for the repair types first. */
  const goOn = (then: AfterRepairTypes): void => {
    if (then === 'handover') {
      closeStep();
      onHandover(ticketId);
    } else setStep({ kind: then });
  };
  const leaveStep = useCallback((): void => {
    const guard = stepGuardRef.current;
    const close = (): void => setStep({ kind: 'none' });
    if (guard === null) close();
    else guard(close);
  }, []);
  const stepOpen = step.kind !== 'none';

  useEffect(() => {
    onRegisterStepBack?.(() => {
      // An open photo or the photo sheet closes first, then a step, then the ticket.
      if (photosBack.current()) return true;
      if (moreBack.current) {
        setMoreOpen(false);
        return true;
      }
      if (!stepOpen) return false;
      leaveStep();
      return true;
    });
    return () => onRegisterStepBack?.(null);
  }, [stepOpen, onRegisterStepBack, leaveStep]);

  useEffect(() => {
    onRegisterDiscardGuard?.((proceed) => {
      const guard = stepGuardRef.current;
      if (guard === null) proceed();
      else guard(proceed);
    });
    return () => onRegisterDiscardGuard?.(null);
  }, [onRegisterDiscardGuard]);

  const stale = openStepStale(
    // Choosing which price to put right is a price change, until one is chosen.
    step.kind === 'pickPrice' ? { kind: 'changePrice' } : step,
    ticket,
    can,
    runtime.userId,
    now(),
    limitDays,
  );
  // A step that asked an owner instead (a discount, a cancel, a DP fix, a refund or a lower bill
  // beyond this person) says so.
  const asked = (): void => {
    closeStep();
    setDone(ta('approvals.done.asked'));
  };
  const correction = priceToCorrect(ticket?.quoteLines ?? []);
  const offer =
    ticket !== undefined && choicesOpen(ticket) ? () => setStep({ kind: 'offerPrices' }) : null;
  const stepProps = {
    chrome,
    ticketId,
    stale,
    onDone: closeStep,
    onCancel: leaveStep,
    onRegisterDiscardGuard: registerStepGuard,
  };

  // Writes the message and opens WhatsApp on the customer's number; the person checks it and sends.
  // A phone opens the app itself, so a phone without WhatsApp says so instead of landing in a
  // browser; the web preview keeps the wa.me link.
  const recordMessage = useRecordCustomerMessage(runner);
  const sendMessage = (kind: CustomerMessageKind, row: TicketDetailRow): void => {
    const url = customerMessageUrl(
      kind,
      row,
      storeName,
      runtime.statusSite,
      Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl,
      reviewLink,
    );
    if (url === null) return;
    setDone(null);
    setMessageFailed(false);
    openLink(url).then(
      () => recordMessage(kind, row.id),
      () => setMessageFailed(true),
    );
  };

  switch (step.kind) {
    case 'before':
    case 'after':
      return (
        <WorkPhotosStep
          {...stepProps}
          stage={step.kind}
          claimOf={ticket?.claimOfTicketId ?? null}
          onDone={() => {
            closeStep();
            if (step.kind === 'before') changed(tn('repair.done.start'), 'repair.work_started');
            else changed(tn(repairedDoneKey(ticket)), 'repair.marked_repaired');
          }}
        />
      );
    case 'markUnrepairable':
      if (ticket === undefined) break;
      return (
        <UnrepairableStep
          {...stepProps}
          ticket={ticket}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.unrepairable'));
          }}
        />
      );
    case 'sendOut':
      return (
        <SendDeviceOutStep
          {...stepProps}
          onDone={() => {
            closeStep();
            setDone(tn('repair.outside.sent'));
          }}
        />
      );
    case 'takeBack':
      return (
        <TakeDeviceBackStep
          {...stepProps}
          from={outsideFrom(ticket)}
          storeJob={ticket?.storeJob ?? null}
          onDone={() => {
            closeStep();
            setDone(tn('repair.outside.back'));
          }}
        />
      );
    case 'outsidePrice':
      return (
        <OutsidePriceStep
          {...stepProps}
          job={step.job}
          onDone={() => {
            closeStep();
            setDone(tn('repair.outside.costSaved'));
          }}
        />
      );
    case 'waitForParts':
      return (
        <WaitForPartsStep
          {...stepProps}
          device={
            ticket === undefined
              ? undefined
              : { brand: ticket.deviceBrand, model: ticket.deviceModel }
          }
          onDone={() => {
            closeStep();
            changed(tn('repair.done.waitForParts'), 'repair.work_paused');
          }}
        />
      );
    case 'undoHandover':
      return (
        <UndoHandoverStep
          {...stepProps}
          onAsked={asked}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.handoverUndone'));
          }}
        />
      );
    case 'release':
      if (ticket === undefined) break;
      return (
        <ReleaseDeviceStep
          {...stepProps}
          waited={limitDays === null ? null : uncollectedDays(ticket, limitDays, now())}
          onDone={() => {
            closeStep();
            setDone(
              tn(
                limitDays === null || uncollectedDays(ticket, limitDays, now()) === null
                  ? 'repair.done.givenToShop'
                  : 'repair.release.done',
              ),
            );
          }}
        />
      );
    case 'markLost':
      return (
        <MarkLostStep
          {...stepProps}
          facts={{
            downPayment: ticket?.downPayment ?? null,
            outside: ticket === undefined ? null : lostOutsideNote(ticket),
          }}
          onDone={() => {
            closeStep();
            setDone(tn('repair.lost.done'));
          }}
        />
      );
    case 'reopenCancelled':
      if (ticket === undefined) break;
      return (
        <ReopenCancelledStep
          {...stepProps}
          ticket={ticket}
          onDone={() => {
            closeStep();
            setDone(tn('repair.reopen.done'));
          }}
        />
      );
    case 'changeReadyBy':
      if (ticket === undefined) break;
      return (
        <ChangeReadyByStep
          {...stepProps}
          ticket={ticket}
          now={now}
          onDone={(moved, tell) => {
            closeStep();
            if (tell) sendMessage('readyBy', moved);
            setDone(readyByDone(moved, now()));
          }}
        />
      );
    case 'shopDamage':
      if (ticket === undefined) break;
      return (
        <ShopDamageStep
          {...stepProps}
          ticket={ticket}
          onDone={(said) => {
            closeStep();
            setDone(said);
          }}
        />
      );
    case 'agreeRisks':
      if (ticket === undefined) break;
      return (
        <AgreeRisksStep
          {...stepProps}
          ticket={ticket}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.risksAgreed'));
          }}
        />
      );
    case 'addNote':
      return (
        <AddNoteStep
          {...stepProps}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.noteAdded'));
          }}
        />
      );
    case 'logCall':
      return (
        <LogCallStep
          {...stepProps}
          phone={step.phone}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.callLogged'));
          }}
        />
      );
    case 'changeCancelFee':
      if (ticket === undefined) break;
      return (
        <ChangeCancelFeeStep
          {...stepProps}
          ticket={ticket}
          onAsked={asked}
          current={(ticket.cancelFee ?? 0) - ticket.reduced}
          paid={ticket.downPayment ?? 0}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.cancelFeeChanged'));
          }}
        />
      );
    case 'correctDetails':
      return (
        <CorrectDetailsStep
          {...stepProps}
          ticket={step.ticket}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.corrected'));
          }}
        />
      );
    case 'cancel':
      return (
        <CancelStep
          {...stepProps}
          finished={ticket !== undefined && finishedRepair(ticket)}
          workStarted={ticket?.workStarted ?? false}
          price={ticket?.quoteTotal ?? 0}
          claimOf={ticket?.claimOfTicketId ?? null}
          onAsked={asked}
          downPayment={ticket?.downPayment ?? 0}
          discounted={discountsStanding(ticket?.quoteLines ?? [])}
        />
      );
    case 'assign':
      return (
        <AssignStep
          now={now()}
          {...stepProps}
          currentTechnicianId={ticket?.technicianId ?? null}
          repairTypes={(ticket?.repairTypes ?? []).map((type) => type.item)}
          onDone={() => {
            closeStep();
            changed(tn('repair.done.assigned'), 'repair.technician_assigned');
          }}
        />
      );
    case 'changePrice':
      return (
        <PriceChangeStep
          {...stepProps}
          mode="change"
          onCorrect={correction === null ? null : () => setStep(correction)}
          onOffer={offer}
          discounted={discountsStanding(ticket?.quoteLines ?? [])}
          total={ticket?.quoteTotal ?? 0}
          onDone={(said) => {
            closeStep();
            setDone(tn(said));
          }}
          onAsked={asked}
          onReduce={(suggested) => setStep({ kind: 'reduce', suggested })}
        />
      );
    case 'proposePrice':
      return (
        <PriceChangeStep
          {...stepProps}
          mode="propose"
          onOffer={offer}
          discounted={discountsStanding(ticket?.quoteLines ?? [])}
          total={ticket?.quoteTotal ?? 0}
          // The new line sits lower on the page, so the press is answered in words.
          onDone={(said) => {
            closeStep();
            setDone(tn(said));
          }}
          onReduce={(suggested) => setStep({ kind: 'reduce', suggested })}
        />
      );
    case 'offerPrices':
      return (
        <OfferPricesStep
          {...stepProps}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.choicesOffered'));
          }}
        />
      );
    case 'pickPrice':
      return (
        <PriceToCorrectStep
          {...stepProps}
          onCancel={() => setStep({ kind: 'changePrice' })}
          lines={(ticket?.quoteLines ?? []).filter(correctableLine)}
          onPick={(line) =>
            setStep({ kind: 'correctPrice', lineId: line.id, was: line.amount, line })
          }
        />
      );
    case 'correctPrice':
      return (
        <PriceCorrectionStep
          {...stepProps}
          onCancel={() =>
            setStep(correction?.kind === 'pickPrice' ? correction : { kind: 'changePrice' })
          }
          line={step.line}
          discounted={discountsStanding(ticket?.quoteLines ?? [])}
          total={ticket?.quoteTotal ?? 0}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.priceCorrected'));
          }}
          onAsked={asked}
          onReduce={(suggested) => setStep({ kind: 'reduce', suggested })}
        />
      );
    case 'proposal':
      if (step.line.choiceId !== null) {
        return (
          <PickPriceStep
            {...stepProps}
            choices={choicesWith(step.line, ticket?.quoteLines ?? [])}
            total={ticket?.quoteTotal ?? 0}
            onDone={(said) => {
              closeStep();
              setDone(said);
            }}
          />
        );
      }
      return (
        <ProposalStep
          {...stepProps}
          line={ticket?.quoteLines.find((line) => line.id === step.lineId) ?? step.line}
          total={ticket?.quoteTotal ?? 0}
        />
      );
    case 'downPayment':
      return (
        <DownPaymentStep
          {...stepProps}
          customerId={ticket?.customerId ?? null}
          mode={step.mode}
          current={ticket?.downPayment ?? null}
          total={ticket === undefined ? 0 : amountOwed(ticket)}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.downPayment'));
          }}
          onAsked={asked}
        />
      );
    case 'repairTypes':
      return (
        <RepairTypesStep
          {...stepProps}
          current={ticket?.repairTypes ?? []}
          onDone={() => {
            if (step.then !== undefined) {
              goOn(step.then);
              return;
            }
            closeStep();
            setDone(tn('repair.done.repairTypes'));
          }}
          onSkip={
            step.then === undefined
              ? undefined
              : () => {
                  if (step.then !== undefined) goOn(step.then);
                }
          }
        />
      );
    case 'claimReason':
      return (
        <ClaimReasonStep
          {...stepProps}
          claimOf={ticket?.claimOfTicketId ?? null}
          current={ticket === undefined ? null : claimReasonOf(ticket.outcome, ticket.events)}
          onDone={() => {
            closeStep();
            setDone(tn('repair.done.claimReasonChanged'));
          }}
        />
      );
    case 'print':
      if (ticket === undefined || runtime.printing === undefined) break;
      return (
        <PrintStep
          chrome={chrome}
          ticket={ticket}
          printing={runtime.printing}
          onCancel={closeStep}
          onDone={(notice) => {
            closeStep();
            setDone(tn(notice));
          }}
        />
      );
    case 'takeFromPhone': {
      const phone = ticket === undefined ? null : donorPhone(ticket);
      if (ticket === undefined || phone === null || runtime.inventory === undefined) break;
      return (
        <InventoryRuntimeProvider runtime={runtime.inventory}>
          <TakeFromPhoneStep
            chrome={chrome}
            phone={phone}
            device={{ brand: ticket.deviceBrand, model: ticket.deviceModel }}
            onCancel={closeStep}
            onDone={() => {
              closeStep();
              setDone(ti('inventory.fromPhone.done'));
            }}
          />
        </InventoryRuntimeProvider>
      );
    }
    case 'takePart':
    case 'putBackPart': {
      const inventory = runtime.inventory;
      if (ticket === undefined || inventory === undefined) break;
      const use = partUse(ticket);
      return (
        <InventoryRuntimeProvider runtime={inventory}>
          {step.kind === 'takePart' ? (
            <TakePartStep
              chrome={chrome}
              use={use}
              device={{ brand: ticket.deviceBrand, model: ticket.deviceModel }}
              onCancel={closeStep}
              onDone={() => {
                closeStep();
                setDone(ti('inventory.done.taken'));
              }}
            />
          ) : (
            <PutBackStep
              chrome={chrome}
              use={use}
              part={step.part}
              onCancel={closeStep}
              onDone={(said) => {
                closeStep();
                setDone(said);
              }}
            />
          )}
        </InventoryRuntimeProvider>
      );
    }
    case 'approval': {
      const request =
        query.status === 'ready'
          ? query.data.approvals.find((row) => row.id === step.requestId)
          : undefined;
      if (request === undefined) break;
      return (
        <ApprovalStep
          chrome={chrome}
          port={runtime.approvals}
          request={request}
          description={describeRepairApproval(request)}
          subject={
            query.status === 'ready' && query.data.ticket !== undefined
              ? ticketSubject(query.data.ticket)
              : undefined
          }
          now={now()}
          onCancel={closeStep}
          onDone={(notice) => {
            closeStep();
            setDone(notice);
          }}
          testID={`${testID}.approval`}
        />
      );
    }
    case 'refund':
    case 'reduce': {
      if (ticket === undefined) break;
      const moneyStep = {
        chrome,
        target: ticketMoneyTarget(ticket),
        onCancel: leaveStep,
        onRegisterDiscardGuard: registerStepGuard,
        onDone: () => {
          closeStep();
          setDone(tn(step.kind === 'refund' ? 'repair.done.refund' : 'repair.done.reduce'));
        },
        onAsked: asked,
      };
      return (
        <MoneyRuntimeProvider runtime={money}>
          {step.kind === 'refund' ? (
            <RefundStep {...moneyStep} />
          ) : (
            <ReduceChargeStep {...moneyStep} suggested={step.suggested} />
          )}
        </MoneyRuntimeProvider>
      );
    }
    case 'receive':
      return (
        <MoneyRuntimeProvider runtime={money}>
          <ReceiveDebtStep
            chrome={chrome}
            balances={[step.balance]}
            onDone={() => {
              closeStep();
              setDone(tsales('sales.customerList.paid'));
            }}
            onCancel={leaveStep}
            onRegisterDiscardGuard={registerStepGuard}
            onReduce={
              ticket !== undefined && ticketMoneyActions(ticket, runtime.hasPermission).reduce
                ? () => setStep({ kind: 'reduce' })
                : undefined
            }
            testID={`${testID}.receive`}
          />
        </MoneyRuntimeProvider>
      );
    case 'none':
      break;
  }

  const perform = (action: TicketAction, row: TicketDetailRow): void => {
    const move = ticketMove(action, row);
    if (move === null) return;
    if (move.kind === 'run') {
      runInPlace(action, move.command);
      return;
    }
    const next = move.step;
    const typesFirst = asksRepairTypes(next.kind, row, can);
    if (typesFirst !== null) setStep({ kind: 'repairTypes', then: typesFirst });
    else if (next.kind === 'handover') onHandover(ticketId);
    else if (next.kind === 'correctDetails') setStep({ kind: next.kind, ticket: row });
    else if (next.kind === 'proposal') setStep(next);
    else if (next.kind === 'logCall') {
      const [phone] = phonesOf(row);
      if (phone !== undefined) setStep({ kind: next.kind, phone });
    } else setStep({ kind: next.kind });
  };

  // The next step is the bottom action, in the thumb zone like every other flow, with "Lainnya"
  // beside it for its one real alternative and the rarer moves; cancelling is also kept apart at the
  // end of the page so it is never hit by habit.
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
  const approvals = query.status === 'ready' ? query.data.approvals : [];
  // A cancel asked of an owner holds the work: no next step is pushed until it is answered.
  const cancelAsked = waitingCancel(approvals);
  const primary = stepBesideCancel(cancelAsked, layout.next) ?? undefined;
  const main =
    ticket === undefined
      ? null
      : ticketMainStep(
          approvals,
          primary ?? null,
          ticketMoneyActions(ticket, runtime.hasPermission),
          runtime.roomOf,
        );
  const closedThere = ticket === undefined ? null : (forStoreFact(ticket)?.closed ?? null);
  // Cancelling the servisan or taking its handover back: at the end of the page and in "Lainnya";
  // HP hilang only in "Lainnya".
  const finals = finalActions(actions, 'menu');
  const pageFinals = finalActions(actions, 'page');
  // Ringing the customer tells them as a message would.
  const callAbout = (kind: CustomerMessageKind, row: TicketDetailRow): void => {
    setDone(null);
    openLink(`tel:${row.customerPhone ?? ''}`).then(
      () => recordMessage(kind, row.id),
      () => undefined,
    );
  };
  const label = (action: TicketAction): string =>
    ticketActionLabel(action, can, ticket?.technicianId ?? null, ticket?.quoteLines);

  // One banner at a time: a refusal of what they just did (WhatsApp not opening included;
  // dismissing it shows what it covered), then a rejected op from sync, then what their last action
  // did. The answers to an action sit in the fixed slot so they show wherever the user has
  // scrolled; the rejected op is lasting news about this servisan, so the same strip sits at the top
  // of the page and scrolls away with it, never holding the screen over the rows (font 2.0).
  const rejectedBanner =
    runner.errorCode === null && !messageFailed && rejected > 0 ? (
      <Banner
        variant="danger"
        message={t('sync.rejected.banner', { count: rejected })}
        onPress={onOpenSyncStatus}
        testID={`${testID}.rejectedBanner`}
      />
    ) : null;
  // The last check of the phones did not find it; whoever has it in hand says so there.
  const missingSince =
    ticket !== undefined && flagsMissing(can) && flaggedMissing(ticket)
      ? ticket.missingSince
      : null;
  const missingBanner =
    missingSince === null ? null : (
      <Banner
        variant="danger"
        message={tn('repair.check.missingSince', { time: formatDayTimeInText(missingSince) })}
        actionLabel={checksPhones(can) ? tn('repair.check.foundIt') : undefined}
        onAction={checksPhones(can) ? markFound : undefined}
        testID={`${testID}.missing`}
      />
    );
  const banner =
    runner.errorCode !== null ? (
      <ActionErrorBanner
        errorCode={runner.errorCode}
        onDismiss={runner.clearError}
        testID={`${testID}.actionError`}
      />
    ) : messageFailed ? (
      <Banner
        variant="danger"
        message={tn('repair.message.openFailed')}
        onPress={() => setMessageFailed(false)}
        testID={`${testID}.messageFailed`}
      />
    ) : rejected === 0 && done !== null ? (
      <Banner
        variant="info"
        message={done}
        onPress={() => setDone(null)}
        testID={`${testID}.done`}
      />
    ) : undefined;

  const leading = ticket === undefined ? undefined : lead(ticket);
  return (
    <AppShell
      scrollable
      wide
      title={ticket?.ticketNumber ?? tn('repair.ticket.title')}
      titleVariant="detail"
      stampTitle={justOpened && ticket !== undefined}
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={banner}
      pageBanner={rejectedBanner ?? missingBanner ?? undefined}
      overlay={
        moreOpen && ticket !== undefined ? (
          <Sheet
            title={tn('repair.action.more')}
            closeLabel={t('core.action.close')}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          >
            {/* In the groups and order of the PC's menu. Cancelling and taking a handover back are
                looked for here too, last and in red; they also stay at the end of the page, apart
                from the next step. */}
            {ticketMoveSections<SheetMove>([
              ...sheetActions(ticket),
              ...finals.map((action) => ({
                key: action,
                label: tn(actionKey(action, ticket.technicianId)),
                onPress: () => perform(action, ticket),
              })),
            ]).map((section, index) => (
              <View key={section.group} style={index === 0 ? null : styles.moveGroup}>
                {section.label === null ? null : (
                  <Text style={styles.moveHeading} accessibilityRole="header">
                    {section.label}
                  </Text>
                )}
                {/* Rows reach the sheet's edges; their pictures line up with the title and the headings. */}
                <Rows style={bleedMargins(SHEET_BLEED)}>
                  {section.items.map((item) => {
                    const final = section.group === 'final';
                    return (
                      <ListRow
                        key={item.key}
                        primaryText={item.label}
                        icon={TICKET_MOVE_ICON[item.key]}
                        onPress={() => {
                          setMoreOpen(false);
                          item.onPress();
                        }}
                        danger={final}
                        bleed={SHEET_BLEED}
                        testID={`${testID}.${final ? 'more' : 'action'}.${item.key}`}
                      />
                    );
                  })}
                </Rows>
              </View>
            ))}
          </Sheet>
        ) : (
          photos.overlay
        )
      }
      bottomAction={
        ticket === undefined || (main === null && !hasOthers(ticket)) ? undefined : (
          <BottomActions
            primary={
              main !== null ? (
                renderMain(main, ticket)
              ) : leading === undefined ? undefined : (
                // No next step: the likeliest other move stands in the bar itself, not one
                // "Lainnya" alone across it.
                <Button
                  label={leading.label}
                  icon={TICKET_MOVE_ICON[leading.key]}
                  variant="secondary"
                  onPress={leading.onPress}
                  disabled={runner.busy}
                  testID={`${testID}.action.${leading.key}`}
                />
              )
            }
            more={
              sheetActions(ticket).length + finals.length === 0 ? undefined : (
                <Button
                  label={tn('repair.action.more')}
                  variant="secondary"
                  onPress={() => setMoreOpen(true)}
                  disabled={runner.busy}
                  testID={`${testID}.more.open`}
                />
              )
            }
          />
        )
      }
      testID={testID}
    >
      <QueryView query={query} onBack={onBack} onRetry={reload} testID={testID}>
        {(data) => (data.ticket === undefined ? null : renderTicket(data.ticket, data.approvals))}
      </QueryView>
    </AppShell>
  );

  /**
   * The rarer moves, printing among them: on a phone a slip is a PDF to share, now and then. A
   * correction to a servisan that went home (money back, a part taken late) is always behind
   * "Lainnya", never a button of its own that reads as the next step.
   */
  function hasOthers(row: TicketDetailRow): boolean {
    return secondaryActions(row).length + moreActions(row).length + finals.length > 0;
  }

  /** The step the bar leads with. */
  function renderMain(step: TicketMainStep, row: TicketDetailRow): React.JSX.Element {
    switch (step.kind) {
      case 'answer':
        return (
          <Button
            label={tn('repair.approval.answer')}
            icon={TICKET_MOVE_ICON.answer}
            onPress={() => setStep({ kind: 'approval', requestId: step.request.id })}
            disabled={runner.busy}
            testID={`${testID}.action.answer`}
          />
        );
      case 'action':
        return (
          <Button
            label={label(step.action)}
            icon={TICKET_MOVE_ICON[step.action]}
            // The other store closed its servisan on this phone: the warning on top comes first.
            variant={closedThere === null ? 'primary' : 'secondary'}
            onPress={() => perform(step.action, row)}
            busy={runner.busy}
            disabled={runner.busy}
            testID={`${testID}.action.${step.action}`}
          />
        );
      case 'receive':
        return (
          <Button
            label={tm('money.kas.receive')}
            icon={TICKET_MOVE_ICON.receive}
            onPress={() => {
              if (debt === null) return;
              setDone(null);
              setStep({ kind: 'receive', balance: debt.balance });
            }}
            disabled={runner.busy}
            testID={`${testID}.receive`}
          />
        );
      case 'refund':
        return (
          <Button
            label={tm('money.refund.title')}
            icon={TICKET_MOVE_ICON.refund}
            onPress={() => {
              setDone(null);
              setStep({ kind: 'refund' });
            }}
            disabled={runner.busy}
            testID={`${testID}.refund`}
          />
        );
    }
  }

  /** With no next step, the first other move takes the bar's place for one. */
  function lead(row: TicketDetailRow): SheetMove | undefined {
    // A correction (money back, a part taken late) never stands alone where a next step would.
    return main !== null
      ? undefined
      : [...secondaryActions(row), ...moreActions(row)].find((item) => item.correction !== true);
  }

  /** What "Lainnya" lists: every other move but the one already standing in the bar. */
  function sheetActions(row: TicketDetailRow): readonly SheetMove[] {
    const first = lead(row);
    return [...secondaryActions(row), ...moreActions(row)].filter(
      (item) => item.key !== first?.key,
    );
  }

  /**
   * The other moves a person makes often from here (the one real alternative to the next step,
   * messaging the customer, a warranty claim): first in "Lainnya", beside the next step at the
   * bottom, so they cost no row of the page.
   */
  function secondaryActions(row: TicketDetailRow): readonly SheetMove[] {
    const alternative = layout.alternative;
    return [
      // An answer leads the bar: the next step waits first behind it.
      ...(main?.kind !== 'answer' || primary === undefined
        ? []
        : [{ key: primary, label: label(primary), onPress: () => perform(primary, row) }]),
      ...(claimAction === null
        ? []
        : [
            {
              key: 'warrantyClaim' as const,
              label: tn('repair.warrantyClaim.action'),
              onPress: () => onStartClaim?.(claimIntakeDraft(row, tn('repair.warrantyClaim.line'))),
            },
          ]),
      ...(messageKind === null
        ? []
        : [
            {
              key: 'message' as const,
              label: tn(MESSAGE_ACTION_KEY[messageKind]),
              onPress: () => sendMessage(messageKind, row),
            },
          ]),
      ...(alternative === null
        ? []
        : [
            {
              key: alternative,
              label: label(alternative),
              onPress: () => perform(alternative, row),
            },
          ]),
    ];
  }

  function moreActions(row: TicketDetailRow): readonly SheetMove[] {
    const inventory = runtime.inventory;
    return [
      // A call is asked about once the number is tapped.
      ...layout.more
        .filter((action) => action !== 'logCall')
        .map((action) => ({
          key: action,
          label: label(action),
          onPress: () => perform(action, row),
        })),
      ...(runtime.printing === undefined
        ? []
        : [
            {
              key: 'print' as const,
              label: tn('repair.print.title'),
              onPress: () => setStep({ kind: 'print' }),
            },
          ]),
      ...(ticketMoneyActions(row, runtime.hasPermission).refund === 'correction'
        ? [
            {
              key: 'refund' as const,
              label: tm('money.refund.title'),
              onPress: () => setStep({ kind: 'refund' }),
              correction: true as const,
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
              onPress: () => setStep({ kind: 'takePart' }),
              correction: true as const,
            },
          ]
        : []),
      // Who changed this servisan and when, for an owner; never the bar's lead move.
      ...(openHistory === null
        ? []
        : [
            {
              key: 'history' as const,
              label: t('auth.audit.title'),
              onPress: () => openHistory({ id: row.id, name: row.ticketNumber }),
              correction: true as const,
            },
          ]),
    ];
  }

  function renderTicket(
    row: TicketDetailRow,
    approvals: readonly ApprovalRow[],
  ): React.JSX.Element {
    const lock = row.devicePasscode === null ? null : decodeScreenLock(row.devicePasscode);
    // The phone's name reads as one ("Samsung Galaxy A14"); its colour is a line of its own, so a
    // wrap never leaves a "·" at a line's end or start.
    const device = [row.deviceBrand, row.deviceModel].filter((s) => s !== '').join(' ');
    // An action that changes one fact sits beside that fact; the bottom action is never repeated.
    // Beside the technician's name the verb alone says it: "Pilih" or "Ganti".
    const shortAssignKey: RepairKey =
      row.technicianId === null ? 'repair.action.assignShort' : 'repair.action.reassignShort';
    const donor = donorPhone(row);
    const contextual = (action: TicketAction, edge?: 'end'): ReactNode =>
      besideFact(action, row) && actions.includes(action) && primary !== action ? (
        <TextButton
          label={
            action === 'assign'
              ? tn(shortAssignKey)
              : action === 'changeCancelFee'
                ? tn('repair.cancelFee.short')
                : action === 'correctDetails' ||
                    action === 'changeReadyBy' ||
                    action === 'agreeRisks' ||
                    action === 'shopDamage'
                  ? t('core.action.edit')
                  : label(action)
          }
          accessibilityLabel={label(action)}
          onPress={() => perform(action, row)}
          disabled={runner.busy}
          edge={edge}
          testID={`${testID}.action.${action}`}
        />
      ) : null;
    const moveReady = contextual('changeReadyBy');
    const taker = collectedBy(row);
    const notes = ticketNotes(row);
    const risks = agreedRisks(row);
    const damage = shopDamage(row);
    const other = otherPhone(row);
    const rang = lastCall(row);
    const called = (phone: string) =>
      actions.includes('logCall') ? () => setStep({ kind: 'logCall', phone }) : undefined;
    const wait = waitingFact(row, can.intake);
    const messages = messagesFact(row, sendsMessages, can.intake);
    // Who told the customer their phone waits, and when: so nobody messages them twice in a day.
    const reminded = row.location === 'in_store' ? reminderSummary(row.events, row.readyAt) : null;
    // The counter and owners call the customer about a phone left too long; technicians need not.
    const waited =
      flagsUncollected(can) && uncollectedLimit.status === 'ready'
        ? uncollectedDays(row, uncollectedLimit.data.days, now())
        : null;
    const cancelled = row.outcome === 'cancelled';
    const ended = endedUnrepaired(row);
    const outside = outsideFact(row, now());
    const theirs = forStoreFact(row);
    // Just taken in, its customer may still have phones on the counter.
    const nextPhone =
      justOpened && can.intake && onStartClaim !== undefined ? nextPhoneIntakeDraft(row) : null;
    return (
      <View testID={`${testID}.content`}>
        {/* On a tablet the photos and history sit beside the record instead of under it. */}
        <Columns
          testID={`${testID}.columns`}
          start={
            <>
              {closedThere === null ? null : (
                <View style={styles.untold}>
                  <Banner
                    variant="warning"
                    message={closedThere}
                    testID={`${testID}.closedThere`}
                  />
                </View>
              )}
              {row.failedMessage === null ? null : (
                <View style={styles.untold}>
                  <Banner
                    variant="warning"
                    message={failedMessageNote(row.failedMessage)}
                    {...(untold === null
                      ? {}
                      : row.failedMessage === 'unreachable'
                        ? {
                            actionLabel: tn('repair.messages.call'),
                            onAction: () => callAbout(untold, row),
                          }
                        : {
                            actionLabel: tn(MESSAGE_ACTION_KEY[untold]),
                            onAction: () => sendMessage(untold, row),
                          })}
                    testID={`${testID}.untold`}
                  />
                </View>
              )}
              <Card freshId={row.id} testID={`${testID}.summary`}>
                <View style={styles.statusRow}>
                  <StatusChip status={ticketStatus(row)} testID={`${testID}.status`} />
                  {ended === null ? null : <StatusChip status={ended} testID={`${testID}.ended`} />}
                  {/* Not synced yet: said on the record, not only by the header's cloud. A refused
                      change has its own banner above. */}
                  <SyncStatusChip
                    syncStatuses={unsynced}
                    pendingLabel={t('sync.chip.pending')}
                    rejectedLabel={t('sync.chip.rejected')}
                    onPressRejected={onOpenSyncStatus}
                    testID={`${testID}.sync`}
                  />
                  {debt === null ? null : (
                    <Chip
                      label={tn('repair.board.owed', { amount: formatMoney(debt.balance.balance) })}
                      icon="money"
                      tone="warning"
                      testID={`${testID}.unpaid`}
                    />
                  )}
                  {customerWaits(row) ? (
                    <Chip
                      label={tn('repair.board.waiting')}
                      icon="customer"
                      tone="warning"
                      testID={`${testID}.waiting`}
                    />
                  ) : null}
                  {cancelAsked === undefined ? null : (
                    <Chip
                      label={tn('repair.approval.cancelWaiting')}
                      icon="pending"
                      tone="warning"
                      testID={`${testID}.cancelWaiting`}
                    />
                  )}
                  {row.claimOf === null ? null : (
                    <Chip
                      label={tn('repair.warrantyClaim.title')}
                      icon="repair"
                      testID={`${testID}.claimChip`}
                    />
                  )}
                  {waited === null ? null : (
                    <Chip
                      label={tn('repair.board.waited', { days: waited })}
                      icon="warning"
                      tone="warning"
                      testID={`${testID}.uncollected`}
                    />
                  )}
                </View>
                <View style={styles.customerRow}>
                  <CoachedView style={styles.customerName} testID={`${testID}.who`}>
                    <RecordName
                      record={{ kind: CUSTOMER_RECORD_KIND, id: row.customerId }}
                      name={row.customerName}
                      style={styles.customer}
                      heading
                      testID={`${testID}.customer`}
                    />
                  </CoachedView>
                  {contextual('correctDetails', 'end')}
                </View>
                {/* Tap to call: the counter rings the customer when the phone is ready or a price
                    changes, and is asked on the way back whether they answered. */}
                {row.customerPhone === null ? null : (
                  <CallPhone
                    phone={row.customerPhone}
                    onCalled={called(row.customerPhone)}
                    testID={`${testID}.phone`}
                  />
                )}
                {other === null ? null : (
                  <CallPhone
                    phone={other}
                    label={tn('repair.customer.otherPhone')}
                    onCalled={called(other)}
                    testID={`${testID}.otherPhone`}
                  />
                )}
                <CustomerNoteLine customerId={row.customerId} testID={`${testID}.customerNote`} />
                {rang === null ? null : (
                  <Text
                    style={[repairStyles.caption, styles.lastCall]}
                    testID={`${testID}.lastCall`}
                  >
                    {tn('repair.call.last', { call: rang })}
                  </Text>
                )}
                <View style={styles.deviceBox}>
                  <CatalogPhoto
                    brand={row.deviceBrand}
                    model={row.deviceModel}
                    large
                    testID={`${testID}.devicePhoto`}
                  />
                  <View style={styles.deviceText}>
                    <Text style={styles.device} testID={`${testID}.device`}>
                      {device}
                    </Text>
                    {row.deviceColor === '' ? null : (
                      <Text style={styles.deviceColor} testID={`${testID}.deviceColor`}>
                        {row.deviceColor}
                      </Text>
                    )}
                    <CoachedView testID={`${testID}.complaint`}>
                      <Text style={styles.complaintLabel}>{tn('repair.condition.complaint')}</Text>
                      <Text style={styles.complaint}>{row.complaint}</Text>
                    </CoachedView>
                  </View>
                </View>
              </Card>
              {nextPhone === null ? null : (
                <TextButton
                  label={tn('repair.action.nextPhone')}
                  accessibilityLabel={tn('repair.action.nextPhoneFull')}
                  icon="add"
                  onPress={() => onStartClaim?.(nextPhone)}
                  disabled={runner.busy}
                  testID={`${testID}.action.nextPhone`}
                />
              )}

              <ApprovalSection
                rows={approvals}
                describe={describeRepairApproval}
                onOpen={(request) => setStep({ kind: 'approval', requestId: request.id })}
                testID={`${testID}.approvals`}
              />

              <View style={styles.facts}>
                {/* Why it ended comes first: it is what the customer asks at pickup. */}
                {cancelled ? renderOutcomeNote(row) : null}
                <FactGrid>
                  {outside === null ? null : (
                    <Fact
                      label={outside.label}
                      value={outside.who}
                      action={
                        row.outPhone === null ? undefined : (
                          <TextButton
                            label={tn('repair.outside.call')}
                            onPress={() => void openLink(`tel:${row.outPhone ?? ''}`)}
                            testID={`${testID}.outside.call`}
                          />
                        )
                      }
                      testID={`${testID}.outside`}
                      wide
                    >
                      {outside.lines.map((line) => (
                        <Text key={line} style={repairStyles.muted}>
                          {line}
                        </Text>
                      ))}
                    </Fact>
                  )}
                  {theirs === null ? null : (
                    <Fact
                      label={theirs.label}
                      value={theirs.value}
                      wide
                      testID={`${testID}.forStore`}
                    />
                  )}
                  {outsideJobs.map((one, index) => (
                    <Fact
                      key={one.job.id}
                      label={tn('repair.outside.cost.title')}
                      value={one.value}
                      action={
                        one.priceLabel === null ? undefined : (
                          <TextButton
                            label={one.priceLabel}
                            accessibilityLabel={tn('repair.outside.cost.title')}
                            onPress={() => {
                              setStep({ kind: 'outsidePrice', job: one.job });
                            }}
                            testID={`${testID}.outsideJob.${String(index)}.price`}
                          />
                        )
                      }
                      testID={`${testID}.outsideJob.${String(index)}`}
                      wide
                    >
                      <Text style={repairStyles.muted}>{one.from}</Text>
                      <InlineAction
                        action={
                          one.pays === null || onRecordCost === undefined ? null : (
                            <Button
                              label={tn('repair.outside.pay')}
                              variant="secondary"
                              size="compact"
                              onPress={() => {
                                if (one.pays !== null) onRecordCost(one.pays);
                              }}
                              testID={`${testID}.outsideJob.${String(index)}.pay`}
                            />
                          )
                        }
                      >
                        {one.paid === null ? null : (
                          <Text
                            style={one.paid.warns ? styles.outsideOwed : repairStyles.muted}
                            testID={`${testID}.outsideJob.${String(index)}.paid`}
                          >
                            {one.paid.text}
                          </Text>
                        )}
                      </InlineAction>
                    </Fact>
                  ))}
                  {damage === null ? null : (
                    <Fact
                      label={tn('repair.damage.title')}
                      value={damage.what}
                      action={contextual('shopDamage')}
                      testID={`${testID}.shopDamage`}
                      wide
                    >
                      <Text style={styles.damageCost}>{damageCostText(damage)}</Text>
                      <Text style={repairStyles.muted}>{damageMeta(damage)}</Text>
                    </Fact>
                  )}
                  {risks === null ? null : (
                    <Fact
                      label={tn('repair.risks.title')}
                      value={risksLines(risks)}
                      action={contextual('agreeRisks')}
                      testID={`${testID}.risks`}
                      wide
                    >
                      <Text style={repairStyles.muted}>{risksMeta(risks)}</Text>
                    </Fact>
                  )}
                  {renderRepairTypes(row)}
                  {renderClaimReason(row)}
                  {renderClaimLinks(row)}
                  {/* Each on its own line: "Ganti" ends the line on the page's right edge like every
                    other action, and a date never breaks in half a row at a large font. */}
                  {/* A cancelled servisan keeps only what happened: no "Belum ada teknisi", no
                      date it was due. */}
                  {cancelled && row.technicianId === null ? null : (
                    <Fact
                      label={tn('repair.ticket.technician')}
                      value={technicianLabel(row)}
                      action={contextual('assign')}
                      testID={`${testID}.technician`}
                      wide
                    />
                  )}
                  {taker === null ? null : (
                    <Fact
                      label={tn('repair.ticket.collectedBy')}
                      value={taker}
                      testID={`${testID}.collectedBy`}
                      wide
                    />
                  )}
                  {wait === null ? null : (
                    <Fact
                      label={tn('repair.ticket.customer')}
                      value={tn(wait.waiting ? 'repair.ticket.waits' : 'repair.ticket.comesBack')}
                      action={
                        wait.canChange ? (
                          <TextButton
                            label={t('core.action.edit')}
                            accessibilityLabel={tn(
                              wait.waiting ? 'repair.ticket.markLeft' : 'repair.ticket.markWaits',
                            )}
                            onPress={() => setWaiting(!wait.waiting)}
                            disabled={runner.busy}
                            testID={`${testID}.waiting.change`}
                          />
                        ) : undefined
                      }
                      testID={`${testID}.waiting`}
                      wide
                    />
                  )}
                  {messages === null ? null : (
                    <Fact
                      label={tn('repair.messages.fact')}
                      value={tn(messagesAnswerKey(messages.agreed))}
                      action={
                        messages.canChange ? (
                          <TextButton
                            label={t('core.action.edit')}
                            accessibilityLabel={tn(
                              messages.agreed === true
                                ? 'repair.messages.markNo'
                                : 'repair.messages.markYes',
                            )}
                            onPress={() => setMessagesAgreed(messages.agreed !== true)}
                            disabled={runner.busy}
                            testID={`${testID}.messages.change`}
                          />
                        ) : undefined
                      }
                      testID={`${testID}.messages`}
                      wide
                    />
                  )}
                  {awaitedPart(row) === null ? null : (
                    <Fact
                      label={tn('repair.work.awaitedPart')}
                      value={awaitedPart(row)?.name ?? ''}
                      testID={`${testID}.awaitedPart`}
                      wide
                    />
                  )}
                  {cancelled || (row.estimatedReadyAt === null && moveReady === null) ? null : (
                    <Fact
                      label={tn('repair.ticket.readyBy')}
                      value={
                        row.estimatedReadyAt === null
                          ? tn('repair.ready.unknown')
                          : keepNumbersWhole(formatDayTime(row.estimatedReadyAt))
                      }
                      action={moveReady ?? undefined}
                      testID={`${testID}.readyBy`}
                      wide
                    />
                  )}
                  {row.deviceImei === null ? null : (
                    // Wide: 15 digits do not fit half a row at a large font, and a number never splits.
                    <Fact
                      label={tn('repair.device.imei')}
                      value={keepNumbersWhole(row.deviceImei)}
                      wide
                    />
                  )}
                  {lock === null ? null : (
                    // The technician needs it to test the phone; hidden until asked so it is not read
                    // over a shoulder at the counter.
                    <Fact
                      label={
                        lock.kind === 'unknown'
                          ? tn('repair.device.passcodeLabel')
                          : `${tn('repair.device.passcodeLabel')} · ${tn(LOCK_KIND_KEY[lock.kind])}`
                      }
                      value={
                        !passcodeShown
                          ? '••••'
                          : lock.kind === 'pattern'
                            ? keepCodeWhole(patternSteps(lock.value))
                            : lock.value
                      }
                      testID={`${testID}.passcode`}
                      wide
                      action={
                        <TextButton
                          label={tn(
                            passcodeShown ? 'repair.passcode.hide' : 'repair.passcode.show',
                          )}
                          onPress={() => setPasscodeShown((shown) => !shown)}
                          testID={`${testID}.passcode.toggle`}
                        />
                      }
                    >
                      {passcodeShown && lock.kind === 'pattern' ? (
                        <PatternLock
                          value={lock.value}
                          size={168}
                          accessibilityLabel={tn('repair.lock.patternLabel')}
                          testID={`${testID}.passcode.pattern`}
                        />
                      ) : null}
                    </Fact>
                  )}
                </FactGrid>
                {cancelled ? null : renderOutcomeNote(row)}
                {reminded === null ? null : (
                  <Text style={styles.complaintLabel} testID={`${testID}.reminded`}>
                    {remindedLine(reminded)}
                  </Text>
                )}
              </View>

              <CustomerReplies
                key={row.id}
                replies={replies}
                priceWaits={priceWaits}
                testID={`${testID}.replies`}
              />
              {notes.length === 0 ? null : (
                <Section
                  title={tn('repair.ticket.notes')}
                  action={
                    actions.includes('addNote') ? (
                      <TextButton
                        label={tn('repair.ticket.addNote')}
                        accessibilityLabel={label('addNote')}
                        onPress={() => perform('addNote', row)}
                        disabled={runner.busy}
                        testID={`${testID}.notes.add`}
                      />
                    ) : undefined
                  }
                  testID={`${testID}.notes`}
                >
                  <View style={styles.notes}>
                    {notes.map((note) => (
                      <View key={note.id} testID={`${testID}.notes.${note.id}`}>
                        <Text style={repairStyles.body}>{note.text}</Text>
                        <Text style={repairStyles.caption}>{note.meta}</Text>
                      </View>
                    ))}
                  </View>
                </Section>
              )}
              {renderPrice(
                row,
                contextual('changePrice') ??
                  contextual('proposePrice') ??
                  contextual('changeCancelFee'),
              )}
              <WrongGradeSection
                ticket={row}
                now={now}
                runner={runner}
                onChecked={setDone}
                testID={`${testID}.wrongGrade`}
              />
              {runtime.inventory === undefined ||
              !runtime.inventory.hasPermission(INVENTORY_PERMISSION.read) ? null : (
                <InventoryRuntimeProvider runtime={runtime.inventory}>
                  <UsedPartsSection
                    use={partUse(row)}
                    editable={canUseParts(row, runtime.userId, runtime.inventory.hasPermission)}
                    takeable={
                      !takePartIsCorrection(row) &&
                      canTakeParts(row, runtime.userId, runtime.inventory.hasPermission)
                    }
                    flagUnreturned={row.outcome === 'cancelled'}
                    onTake={() => setStep({ kind: 'takePart' })}
                    onPutBack={(part) => setStep({ kind: 'putBackPart', part })}
                    onOpenPart={onOpenPart}
                    testID={`${testID}.parts`}
                  />
                  {donor === null ? null : (
                    <PartsFromPhoneSection
                      phone={donor}
                      onTake={() => setStep({ kind: 'takeFromPhone' })}
                      testID={`${testID}.fromPhone`}
                    />
                  )}
                </InventoryRuntimeProvider>
              )}
            </>
          }
          end={
            <>
              {photos.section}
              <TicketVideoSection ticket={row} runner={runner} testID={`${testID}.video`} />
              {renderCondition(row)}
              <DeviceSpecs
                brand={row.deviceBrand}
                model={row.deviceModel}
                repairs={can.work}
                testID={`${testID}.specs`}
              />

              <PhoneRepairs
                ticket={row}
                onOpenTicket={onOpenTicket}
                testID={`${testID}.phoneRepairs`}
              />
              <PastRepairs
                customerId={row.customerId}
                ticketId={row.id}
                imei={row.deviceImei}
                onOpenTicket={onOpenTicket}
                testID={`${testID}.pastRepairs`}
              />

              <Section title={tn('repair.ticket.history')} testID={`${testID}.history`}>
                <Timeline
                  entries={[...row.events].reverse().map(historyEntry)}
                  testID={`${testID}.timeline`}
                />
              </Section>
            </>
          }
        />

        {pageFinals.length === 0 ? null : (
          <View style={styles.cancel}>
            {/* Red text, kept apart at the end as one group: final for the repair, or taking a
                handover back, so it never looks like the next step. The step it opens says what
                it means. */}
            {pageFinals.map((action) => (
              <TextButton
                key={action}
                label={tn(actionKey(action, row.technicianId))}
                icon={TICKET_MOVE_ICON[action]}
                tone="danger"
                onPress={() => perform(action, row)}
                disabled={runner.busy}
                testID={`${testID}.action.${action}`}
              />
            ))}
          </View>
        )}
      </View>
    );
  }

  function renderPrice(row: TicketDetailRow, action: ReactNode): React.JSX.Element {
    const pending = waitingDecisions(row.quoteLines);
    const adds = waitingAmount(row.quoteLines);
    // A proposal can only be decided while the ticket is open; on a closed one it is history.
    const deciding = actions.includes('decidePrice');
    // The bottom action already opens the first proposal; per-line buttons only when there are more.
    const perLine = deciding && pending.length > 1;
    const notCharged = repairNotCharged(row);
    const payment = downPaymentActions(row, can);
    const moneyActions = ticketMoneyActions(row, runtime.hasPermission);
    return (
      <Section title={tn('repair.ticket.price')} action={action} testID={`${testID}.price`}>
        {row.quoteLines.map((line) => {
          const counted = line.status === 'intake' || line.status === 'applied';
          const corrected = correctedFrom(line);
          return (
            <View key={line.id} style={styles.line} testID={`${testID}.line.${line.id}`}>
              <View style={[repairStyles.row, styles.lineRow]}>
                <View style={repairStyles.rowText}>
                  <Text style={counted ? styles.lineText : styles.lineMuted}>
                    {line.description}
                  </Text>
                  <Text style={styles.lineKind}>{tn(PRICE_KIND_KEY[line.kind])}</Text>
                </View>
                <Text style={[counted ? styles.lineText : styles.lineMuted, styles.amount]}>
                  {formatMoney(line.amount)}
                </Text>
              </View>
              {line.status === 'intake' ? null : (
                <Text
                  style={lineWaits(line, row) ? styles.lineWarning : styles.lineKind}
                  testID={`${testID}.line.${line.id}.status`}
                >
                  {lineCaption(line, row)}
                </Text>
              )}
              {corrected === null ? null : (
                <Text style={styles.lineKind} testID={`${testID}.line.${line.id}.corrected`}>
                  {corrected}
                </Text>
              )}
              {perLine && pending.includes(line) ? (
                <View style={styles.lineAction}>
                  <TextButton
                    label={tn('repair.action.decidePrice')}
                    onPress={() => setStep({ kind: 'proposal', lineId: line.id, line })}
                    disabled={runner.busy}
                    testID={`${testID}.decide.${line.id}`}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
        <View style={[repairStyles.row, stackedRows && repairStyles.rowStacked, styles.total]}>
          <Text
            style={[
              notCharged ? styles.notCharged : styles.totalLabel,
              repairStyles.rowText,
              stackedRows && repairStyles.rowTextStacked,
            ]}
          >
            {tn('repair.price.total')}
          </Text>
          <RollingText
            value={row.quoteTotal}
            style={[
              notCharged ? styles.notCharged : styles.totalValue,
              styles.amount,
              repairStyles.rowValue,
            ]}
            testID={`${testID}.total`}
          >
            {formatMoney(row.quoteTotal)}
          </RollingText>
        </View>
        {row.outcome === 'cancelled' && row.location !== 'lost' ? (
          // The repair price stays as quiet history; the number that leads is what the customer
          // owes, the same fee the board and the handover show (Rp 0 when none was set).
          <View style={[repairStyles.row, stackedRows && repairStyles.rowStacked, styles.owed]}>
            {/* Named as the slip and the handover name it: "Biaya cek" once it could not be repaired. */}
            <Text
              style={[
                styles.totalLabel,
                repairStyles.rowText,
                stackedRows && repairStyles.rowTextStacked,
              ]}
            >
              {endFeeLabel(row)}
            </Text>
            <Text
              style={[styles.totalValue, styles.amount, repairStyles.rowValue]}
              testID={`${testID}.cancelFee`}
            >
              {cancelFeeText(row.cancelFee ?? 0)}
            </Text>
          </View>
        ) : null}
        {notCharged ? (
          <Text style={repairStyles.caption} testID={`${testID}.notCharged`}>
            {tn('repair.price.notCharged')}
          </Text>
        ) : null}
        <DownPaymentRows
          total={amountOwed(row)}
          balance={ticketBalance(row)}
          reduced={row.reduced}
          downPayment={row.downPayment}
          paidLabel={paidLabelKey(row)}
          returned={row.location !== 'in_store'}
          action={
            payment.fix === 'correct' ? (
              <TextButton
                label={tn('repair.downPayment.change')}
                accessibilityLabel={tn(downPaymentTitleKey('correct', can.correctDownPayment))}
                onPress={() => setStep({ kind: 'downPayment', mode: 'correct' })}
                disabled={runner.busy}
                testID={`${testID}.downPayment.correct`}
              />
            ) : undefined
          }
          testID={testID}
        />
        {debt === null ? null : (
          <Text
            style={[repairStyles.caption, styles.debt, debt.overdue && styles.overdue]}
            testID={`${testID}.debt`}
          >
            {debt.detail}
          </Text>
        )}
        {payment.fix === 'kas' ? (
          <Text style={repairStyles.caption} testID={`${testID}.downPayment.inKas`}>
            {tn('repair.downPayment.inKas')}
          </Text>
        ) : null}
        {payment.take === null ? null : (
          <View style={styles.lineAction}>
            <TextButton
              label={tn(downPaymentTitleKey(payment.take, can.correctDownPayment))}
              icon="add"
              onPress={() => {
                if (payment.take !== null) setStep({ kind: 'downPayment', mode: payment.take });
              }}
              disabled={runner.busy}
              testID={`${testID}.downPayment.${payment.take}`}
            />
          </View>
        )}
        {!deciding || adds === null ? null : (
          // The total is what the customer agreed to; what a decision would add is said, not summed.
          <Text style={styles.lineWarning} testID={`${testID}.pendingTotal`}>
            {tn('repair.price.pendingTotal', {
              amount: formatMoney(adds),
            })}
          </Text>
        )}
        {moneyActions.reduce ? (
          <View style={styles.moneyActions}>
            <TextButton
              label={tm('money.reduce.action')}
              onPress={() => setStep({ kind: 'reduce' })}
              disabled={runner.busy}
              testID={`${testID}.reduce`}
            />
          </View>
        ) : null}
      </Section>
    );
  }

  /** The last note on it; a cancel's is its reason, with who cancelled it and when. */
  function renderOutcomeNote(row: TicketDetailRow): React.JSX.Element | null {
    return outcomeText(row) === null ? null : (
      <View
        style={[styles.note, row.outcome === 'cancelled' ? styles.endNote : null]}
        testID={`${testID}.note`}
      >
        <Text style={styles.complaintLabel}>{outcomeTextLabel(row)}</Text>
        <Text style={styles.complaint}>{outcomeText(row)}</Text>
        {row.outcome === 'cancelled' && row.cancelledAt !== null ? (
          <Text style={styles.noteMeta} testID={`${testID}.note.meta`}>
            {joinFactsWhole([
              ...(row.cancelledByName === null ? [] : [row.cancelledByName]),
              formatDayTime(row.cancelledAt),
            ])}
          </Text>
        ) : null}
      </View>
    );
  }

  /**
   * What is being repaired, changed from here once the diagnosis shows it, and each type's
   * warranty: how long while the phone is in the store, until when once it went home.
   */
  function renderRepairTypes(row: TicketDetailRow): React.JSX.Element | null {
    const editable = canSetRepairTypes(row, can);
    if (row.repairTypes.length === 0 && !editable) return null;
    return (
      <Fact
        label={tn('repair.repairTypes.title')}
        value={
          row.repairTypes.length === 0
            ? tn('repair.repairTypes.none')
            : repairTypeLines(row).join('\n')
        }
        wide
        action={
          editable ? (
            <TextButton
              label={tn(
                row.repairTypes.length === 0
                  ? 'repair.repairTypes.choose'
                  : 'repair.repairTypes.change',
              )}
              accessibilityLabel={tn('repair.repairTypes.title')}
              onPress={() => {
                setDone(null);
                setStep({ kind: 'repairTypes' });
              }}
              disabled={runner.busy}
              testID={`${testID}.action.repairTypes`}
            />
          ) : null
        }
        testID={`${testID}.repairTypes`}
      />
    );
  }

  /** Why a finished claim's phone came back; an owner or Manajer puts it right from here. */
  function renderClaimReason(row: TicketDetailRow): ReactNode {
    const reason = claimReasonOf(row.outcome, row.events);
    const editable = canChangeClaimReason(row, can);
    if (reason === null && !editable) return null;
    return (
      <Fact
        label={tn('repair.claimReason.title')}
        value={reason === null ? tn('repair.claimReason.empty') : claimReasonLabel(reason)}
        wide
        action={
          editable ? (
            <TextButton
              label={tn(
                reason === null ? 'repair.claimReason.choose' : 'repair.claimReason.change',
              )}
              accessibilityLabel={tn('repair.claimReason.title')}
              onPress={() => {
                setDone(null);
                setStep({ kind: 'claimReason' });
              }}
              disabled={runner.busy}
              testID={`${testID}.action.claimReason`}
            />
          ) : null
        }
        testID={`${testID}.claimReason`}
      />
    );
  }

  /**
   * The servisan a claim is on, with the warranty the claim runs under, or the claims on this one,
   * each a tap away.
   */
  function renderClaimLinks(row: TicketDetailRow): ReactNode {
    const { claimOf } = row;
    const links = [
      ...(claimOf === null
        ? []
        : [
            {
              id: claimOf.id,
              value: [
                claimOf.ticketNumber,
                ...claimOf.repairTypes.map((type) => warrantyLine(type, claimOf.returnedAt, true)),
              ].join('\n'),
              number: claimOf.ticketNumber,
              key: 'of' as const,
            },
          ]),
      ...row.claims.map((claim) => ({
        id: claim.id,
        value: claim.ticketNumber,
        number: claim.ticketNumber,
        key: 'claims' as const,
      })),
    ];
    return links.map((link) => (
      <Fact
        key={link.id}
        label={tn(`repair.warrantyClaim.${link.key}`)}
        value={link.value}
        wide
        action={
          onOpenTicket === undefined ? null : (
            <TextButton
              label={tn('repair.warrantyClaim.open')}
              accessibilityLabel={`${tn(`repair.warrantyClaim.${link.key}`)} ${link.number}`}
              onPress={() => onOpenTicket(link.id)}
              testID={`${testID}.claimLink.${link.id}`}
            />
          )
        }
        testID={`${testID}.claimLink`}
      />
    ));
  }

  function renderCondition(row: TicketDetailRow): React.JSX.Element | null {
    const issues = row.checklist.filter((check) => check.state === 'issue');
    if (issues.length === 0 && row.peripherals.length === 0 && row.intakeNotes === '') return null;
    return (
      <Section title={tn('repair.intake.step.condition')} testID={`${testID}.condition`}>
        {issues.length === 0 ? null : (
          <View style={styles.chipGroup}>
            <Text style={styles.complaintLabel}>{tn('repair.condition.issues')}</Text>
            <View style={styles.chips}>
              {issues.map((check) => (
                <Chip
                  key={check.item}
                  label={optionLabel('checks', { id: check.item, label: check.label })}
                  icon="warning"
                  tone="warning"
                />
              ))}
            </View>
          </View>
        )}
        {row.peripherals.length === 0 ? null : (
          <View style={styles.chipGroup}>
            <Text style={styles.complaintLabel}>{tn('repair.condition.peripherals')}</Text>
            <View style={styles.chips}>
              {row.peripherals.map(({ item, label }) => (
                <Chip
                  key={item}
                  label={optionLabel('accessories', { id: item, label })}
                  icon="check"
                />
              ))}
            </View>
          </View>
        )}
        {row.intakeNotes === '' ? null : (
          <View style={styles.chipGroup}>
            <Text style={styles.complaintLabel}>{tn('repair.condition.notesLabel')}</Text>
            <Text style={styles.complaint}>{row.intakeNotes}</Text>
          </View>
        )}
      </Section>
    );
  }
}

/** The sheet's own padding: its rows reach past it to the edges. */
const SHEET_BLEED = { left: space.lg, right: space.lg };

const styles = StyleSheet.create({
  damageCost: { ...type.bodySm, color: color.text },
  notes: { gap: space.md },
  outsideOwed: { ...type.bodySm, color: color.warning, fontWeight: '600' },
  untold: { marginBottom: space.md },
  // The name wraps and "Ubah" keeps the row's end: it never drops to a line of its own. Its short
  // label leaves the name room, so a long name at a large font wraps between words, not inside one.
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: space.sm,
    marginTop: space.md,
  },
  customerName: { flexShrink: 1, minWidth: 0, marginRight: 'auto' },
  customer: { ...type.title, color: color.text },
  deviceBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    columnGap: space.md,
    marginTop: space.sm,
    padding: space.md,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
  },
  deviceText: { flex: 1 },
  device: { ...type.bodyBold, color: color.text },
  deviceColor: { ...type.bodySm, color: color.textMuted },
  complaintLabel: { ...type.caption, color: color.textMuted, marginTop: space.sm },
  complaint: { ...type.bodySm, color: color.text },
  facts: { marginTop: space.lg },
  note: { marginTop: space.xs },
  endNote: { marginBottom: space.lg },
  noteMeta: { ...type.caption, color: color.textMuted },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  // At the end of the chips' line, or of a line of its own at a large font, never at its start; as
  // tall as a chip, so it adds no height to the row.
  moveGroup: { marginTop: space.lg },
  moveHeading: { ...type.caption, fontWeight: '600', color: color.textMuted },
  cancel: { marginTop: space['2xl'], alignItems: 'center', gap: space.xs },
  line: { paddingVertical: space.sm },
  lineRow: { alignItems: 'flex-start' },
  lineText: { ...type.bodySm, color: color.text },
  lineMuted: { ...type.bodySm, color: color.textMuted },
  lineKind: { ...type.caption, color: color.textMuted },
  overdue: { color: color.danger },
  // Up into the room of the line it is about: the number called, the amount still owed.
  lastCall: { marginTop: -space.sm },
  debt: { marginTop: -space.xs },
  lineWarning: { ...type.caption, color: color.warning },
  lineAction: { alignItems: 'flex-start', marginLeft: -space.sm },
  moneyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    // Under the amounts they act on.
    justifyContent: 'flex-end',
    columnGap: space.md,
    marginRight: -space.sm,
    marginTop: space.xs,
  },
  total: {
    marginTop: space.sm,
    paddingTop: space.md,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  totalLabel: { ...type.bodyBold, color: color.text },
  totalValue: { ...type.heading, color: color.text },
  amount: { ...numeric },
  notCharged: { ...type.bodySm, color: color.textMuted, textDecorationLine: 'line-through' },
  owed: { marginTop: space.sm },
  chipGroup: { marginBottom: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
});

/** The servisan an answer card is on: its number, then whose phone it is. */
function ticketSubject(ticket: TicketDetailRow): ApprovalSubject {
  const device = [ticket.deviceBrand, ticket.deviceModel].filter((s) => s !== '').join(' ');
  return {
    reference: ticket.ticketNumber,
    line: [ticket.customerName, device].filter((s) => s !== '').join(' · ') || null,
  };
}
