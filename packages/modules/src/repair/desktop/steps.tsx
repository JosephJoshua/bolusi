// The short tasks a ticket action opens on the desktop, each a dialog over the board: work photos,
// waiting for parts, cancelling, picking a technician, a price change and deciding a proposal.
// Each runs one command, stays open with the refusal shown when it fails, and closes when it lands.
// The rules are the phone's (flows.ts and the commands); only the presentation differs.
import { formatMoney, t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import {
  Avatar,
  Button,
  CaptureTile,
  Chip,
  ChoiceList,
  ConfirmDialog,
  Dialog,
  RollingText,
  Segmented,
  TextArea,
  TextField,
  ChipGrid,
  type ActionRowProps,
  IconChoice,
  Banner,
} from '@bolusi/ui-web';
import {
  Check,
  CircleCheck,
  Printer,
  Signature,
  type LucideIcon,
  Cpu,
  Droplets,
  LockKeyhole,
  PackageX,
  Pencil,
  Plus,
} from 'lucide-react';
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from 'react';

import { ChangeCheckDialog, PaymentLines, QrisNotes } from '../../money/desktop/PaymentLines.js';
import { tm } from '../../money/i18n.js';
import { QrisDialog } from '../../money/desktop/QrisDialog.js';
import { canSimulateQris } from '../../money/qris.js';
import { PaymentMethodField } from '../../money/desktop/PaymentMethodField.js';
import { handoverLineLabel } from '../handover-checks.js';
import { handoverSignatureLabel, useHandoverForm } from '../handover-form.js';
import { HANDOVER_PHOTO_WARNING_KEY, useHandoverPhotoWarning } from '../handover-photo-warning.js';
import { freeHandoverLines } from '../free-handover.js';
import { bonNotice, payLaterLines } from '../handover-payment.js';
import {
  useActionRunner,
  useCapture,
  useLive,
  type ActionRunner,
  type BulkOutcome,
  type BulkRow,
  useToast,
  useToastScope,
} from '../../screen-kit/index.js';
import {
  WORK_PHOTOS_MAX,
  type SlipPage,
  type WorkPhotoStage,
  UNREPAIRABLE_REASONS,
  type UnrepairableReason,
} from '../constants.js';
import { useChangeCancelFee, type CancelFeeTicket } from '../cancel-fee-ask.js';
import { PRINTER_PROBLEM_KEY } from '../document-printer.js';
import { useDownPaymentForm } from '../down-payment-form.js';
import {
  amountOwed,
  balanceLabelKey,
  capturedThumbnailRef,
  printableSlips,
  timesPrinted,
  toggled,
  type DownPaymentMode,
  type PriceKind,
  type StaleStep,
} from '../flows.js';
import { ta } from '../../approvals/i18n.js';
import { type QuoteLineRow, type TicketDetailRow } from '../queries.js';
import type { TechnicianChoice } from '../queue.js';
import { useAssignMany, useAssignTechnician } from '../assign-technician.js';
import { useCancelTicket } from '../cancel-ticket.js';
import { useCorrectDetails } from '../correct-details.js';
import {
  useMarkLost,
  type LostFacts,
  useMarkUnrepairable,
  useReleaseDevice,
  useSendDeviceOut,
  useTakeDeviceBack,
  useReopenCancelled,
  useUndoHandover,
  useWaitForParts,
  useWorkPhotos,
  withPhotoAt,
} from '../work-steps.js';
import type { OutsideJob } from '../outside-jobs.js';
import type { StoreJobOut } from '../store-jobs.js';
import { usePriceOutsideJob, type OutsidePriceForm } from '../outside-pay.js';
import { useRepairTypesPick } from '../repair-types-pick.js';
import { useChangeClaimReason } from '../claim-reason-pick.js';
import type { ClaimReason } from '../claim-reason.js';
import { ClaimReasonPicker } from './ClaimReasonPicker.js';
import { GradePicker } from './GradePicker.js';
import { LastPaidNote } from './LastPaidNote.js';
import {
  useDecideProposal,
  usePriceChange,
  usePriceCorrection,
  type PriceChangeDone,
} from '../price-change.js';
import { useDecideChoice, useOfferPrices } from '../offer-prices.js';
import { tn, type RepairKey } from '../i18n.js';
import {
  cancelFeeText,
  DOWN_PAYMENT_AMOUNT_KEY,
  INTAKE_STEP_KEY,
  PRICE_KIND_KEY,
  optionLabel,
  refundLabel,
  technicianFacts,
  unrepairableReasonLabel,
  endFeeLabel,
} from '../labels.js';
import { PrinterProblem, useRepairRuntime, type RepairPrinting } from '../runtime.js';
import { PartSearchList } from '../../inventory/desktop/UsedParts.js';
import type { ItemRow } from '../../inventory/queries.js';
import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import { usePartSearch } from '../../inventory/take-part.js';
import { deskPapers, paperLabel, useDevicePaper, useDevicePrinters } from '../paper.js';
import type { SmallPriceQuestion } from '../small-price-check.js';
import { logSlipPrinted, outputSlip, type SlipOutcome } from '../slip-output.js';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';
import { AccessoryChips, CustomerFields, DeviceFields } from './Intake.js';
import { useAddNote, useChangeReadyBy, useLogCall } from '../ready-by-and-notes.js';
import { useAgreeRisks } from '../agree-risks.js';
import { MAX_SHOP_DAMAGE } from '../shop-damage.js';
import { useShopDamage } from '../shop-damage-form.js';
import { AgreedRisksFields } from './AgreedRisks.js';
import {
  MoneyField,
  PrinterProblemBanner,
  StaleNotice,
  photoLabels,
  usePhotoState,
  usePrinterProblem,
} from './parts.js';

export interface StepDialogProps {
  readonly ticketId: string;
  /** Set once the ticket changed elsewhere and this step can no longer finish. */
  readonly stale: StaleStep | null;
  readonly onDone: () => void;
  readonly onClose: () => void;
}

/** The dialog frame every step shares: the stale notice outranks a refusal, both above the body. */
export function StepDialog({
  title,
  description,
  runner,
  stale,
  onRequestClose,
  footer,
  note,
  size,
  children,
  testId,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly runner: ActionRunner;
  readonly stale: StaleStep | null;
  readonly onRequestClose: () => void;
  readonly footer: ReactNode;
  readonly note?: ActionRowProps['note'];
  readonly size?: 'sm' | 'md' | 'lg';
  readonly children: ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  // A step opened over the servisan is a place of its own: what the last one said goes.
  useToastScope(`step:${testId}`, { over: true });
  const banner =
    stale !== null && !runner.busy ? (
      <StaleNotice stale={stale} />
    ) : runner.errorCode !== null ? (
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
    ) : undefined;
  return (
    <Dialog
      open
      onRequestClose={onRequestClose}
      title={title}
      description={description}
      closeLabel={t('core.action.close')}
      banner={banner}
      size={size}
      footer={footer}
      note={note}
      testId={testId}
    >
      {/* A step overtaken elsewhere stays readable but cannot be filled in for a refusal. */}
      <fieldset disabled={stale !== null} className="m-0 min-w-0 border-0 p-0 disabled:opacity-60">
        {children}
      </fieldset>
    </Dialog>
  );
}

/** "Kembali", never "Batal": beside "Batalkan servisan" a "Batal" reads as the same thing. */
export function CancelButton({ onClick }: { readonly onClick: () => void }): React.JSX.Element {
  return <Button label={t('core.action.back')} onClick={onClick} />;
}

/** A very small price's own two answers, in place of the step's: back to it, or yes, that much. */
function SmallPriceAnswers({
  small,
  busy,
  disabled,
  testId,
}: {
  readonly small: SmallPriceQuestion;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <>
      <Button
        label={t('core.action.back')}
        onClick={small.back}
        disabled={busy}
        data-testid={`${testId}.small.back`}
      />
      <Button
        label={small.keepLabel}
        variant="primary"
        onClick={small.keep}
        aria-describedby={`${testId}.question`}
        busy={busy}
        disabled={disabled}
        data-testid={`${testId}.small.keep`}
      />
    </>
  );
}

/** Leaving a step that holds photos or notes asks first, so a mis-click does not lose them. */
export function useLeaveGuard(dirty: boolean, onClose: () => void) {
  // Where to once the person agrees to drop what they typed.
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const leaveFor = (go: () => void): void => (dirty ? setLeaving(() => go) : go());
  return {
    leaveFor,
    requestClose: (): void => leaveFor(onClose),
    confirm: (
      <ConfirmDialog
        open={leaving !== null}
        title={tn('repair.discardPhotos.title')}
        message={tn('repair.discardPhotos.message')}
        confirmLabel={tn('repair.discardPhotos.confirm')}
        cancelLabel={tn('repair.discardPhotos.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setLeaving(null);
          leaving?.();
        }}
        onCancel={() => setLeaving(null)}
        testId="repair.desk.leaveStep"
      />
    ),
  };
}

// ── work photos ─────────────────────────────────────────────────────────────────────────────

function CapturedTile({
  label,
  photo,
  onRetake,
  testId,
}: {
  readonly label: string;
  readonly photo: MediaRef;
  readonly onRetake: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const state = usePhotoState(capturedThumbnailRef(photo));
  return (
    <CaptureTile
      label={label}
      actionLabel={tn('repair.photo.retake')}
      state={state}
      labels={photoLabels()}
      onCapture={onRetake}
      testId={testId}
    />
  );
}

/** Before photos to start work, or after photos (and a note) to mark it repaired; one at least. */
export function WorkPhotosDialog({
  ticketId,
  stale,
  stage,
  claimOf,
  onDone,
  onClose,
}: StepDialogProps & {
  readonly stage: WorkPhotoStage;
  /** The servisan a warranty claim is on: finishing it also asks why the phone came back. */
  readonly claimOf: string | null;
}): React.JSX.Element {
  const { runner, photos, setPhotos, note, setNote, claimReason, missing, copy, dirty, submit } =
    useWorkPhotos(ticketId, stage, claimOf, onDone);
  const leave = useLeaveGuard(stale === null && dirty, onClose);
  const testId = `repair.desk.work.${stage}`;

  const media = useCapture(runner);

  return (
    <>
      <StepDialog
        title={tn(copy.title)}
        description={claimReason === null ? tn(copy.hint) : undefined}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="lg"
        testId={testId}
        note={missing}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn(copy.submit)}
              variant="primary"
              onClick={submit}
              busy={media.busy}
              disabled={missing !== null || stale !== null}
              data-testid={`${testId}.submit`}
            />
          </>
        }
      >
        {claimReason === null ? null : (
          <div className="mb-2">
            <ClaimReasonPicker pick={claimReason} testId={`${testId}.claimReason`} />
            <p className="mt-6 text-small font-medium text-text-muted">{tn(copy.hint)}</p>
          </div>
        )}
        <WorkPhotoGrid {...{ photos, setPhotos, media }} shot={copy.shot} testId={testId} />
        {stage === 'after' ? (
          <TextArea
            className="mt-6"
            label={tn('repair.work.repairNote')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            data-testid={`${testId}.note`}
          />
        ) : null}
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** The photos taken so far, each to take again, and the tile that takes the next one. */
function WorkPhotoGrid({
  photos,
  setPhotos,
  media,
  shot,
  testId,
}: {
  readonly photos: readonly MediaRef[];
  readonly setPhotos: Dispatch<SetStateAction<readonly MediaRef[]>>;
  readonly media: ReturnType<typeof useCapture>;
  /** What each photo is called: "Foto sesudah {n}". */
  readonly shot: RepairKey;
  readonly testId: string;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const take = (index: number): void => {
    void media
      .capture(() => runtime.capturePhoto({ title: tn(shot, { n: index + 1 }) }))
      .then((captured) => {
        if (captured === undefined || captured === null) return;
        setPhotos((current) => withPhotoAt(current, index, captured.mediaRef));
      });
  };
  return (
    <div className="grid grid-cols-4 gap-3">
      {photos.map((photo, index) => (
        <CapturedTile
          key={photo.mediaId}
          label={tn(shot, { n: index + 1 })}
          photo={photo}
          onRetake={() => take(index)}
          testId={`${testId}.photo.${String(index)}`}
        />
      ))}
      {photos.length < WORK_PHOTOS_MAX ? (
        <CaptureTile
          label={tn(shot, { n: photos.length + 1 })}
          actionLabel={tn('repair.photo.take')}
          state={null}
          labels={photoLabels()}
          onCapture={() => take(photos.length)}
          testId={`${testId}.take`}
        />
      ) : null}
    </div>
  );
}

// ── beyond repair ───────────────────────────────────────────────────────────────────────────

const UNREPAIRABLE_ICON: Readonly<Record<UnrepairableReason, LucideIcon>> = {
  board: Cpu,
  water: Droplets,
  noPart: PackageX,
  accountLocked: LockKeyhole,
  other: Pencil,
};

/** Tidak bisa diperbaiki: why, a photo of it, and what the customer pays. */
export function UnrepairableDialog({
  ticket,
  stale,
  onDone,
  onClose,
}: Omit<StepDialogProps, 'ticketId'> & {
  readonly ticket: TicketDetailRow;
}): React.JSX.Element {
  const form = useMarkUnrepairable(ticket, onDone);
  const { runner, missing } = form;
  const media = useCapture(runner);
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  const testId = 'repair.desk.unrepairable';
  // Another reason needs its words, so the field opens right under it; else they may follow the photos.
  const noteField = (
    <TextArea
      label={form.noteLabel}
      value={form.note}
      onChange={(event) => form.setNote(event.target.value)}
      autoFocus={form.noteNeeded}
      rows={2}
      data-testid={`${testId}.note`}
    />
  );
  return (
    <>
      <StepDialog
        title={tn('repair.unrepairable.title')}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="lg"
        testId={testId}
        note={missing ?? form.charges}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.unrepairable.submit')}
              variant="primary"
              onClick={form.submit}
              busy={media.busy}
              disabled={missing !== null || stale !== null}
              data-testid={`${testId}.submit`}
            />
          </>
        }
      >
        <div className="flex flex-col gap-6">
          {form.partsOut === null ? null : (
            <div data-testid={`${testId}.partsOut`}>
              <Banner tone="warning" message={form.partsOut} />
            </div>
          )}
          <IconChoice
            label={tn('repair.unrepairable.ask')}
            options={UNREPAIRABLE_REASONS.map((reason) => ({
              value: reason,
              icon: UNREPAIRABLE_ICON[reason],
              label: unrepairableReasonLabel(reason),
              hint: tn(`repair.unrepairable.hint.${reason}`),
            }))}
            value={form.reason}
            onChange={form.setReason}
            testId={`${testId}.reason`}
          />
          {form.noteNeeded ? noteField : null}
          <WorkPhotoGrid
            photos={form.photos}
            setPhotos={form.setPhotos}
            media={media}
            shot="repair.unrepairable.shot"
            testId={testId}
          />
          {form.noteNeeded ? null : noteField}
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── waiting for parts ───────────────────────────────────────────────────────────────────────

/**
 * "Waiting for parts": what is awaited, and for whoever reads the store's Barang, the part itself,
 * searched in the same list a part is taken from. Its technician is told when it comes in.
 */
export function WaitForPartsDialog({
  ticketId,
  stale,
  device,
  onDone,
  onClose,
}: StepDialogProps & {
  /** The phone being repaired: parts that fit it are offered first. */
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const { runner, note, setNote, part, setPart, canPickPart, dirty, submit } = useWaitForParts(
    ticketId,
    onDone,
  );
  const [picking, setPicking] = useState(false);
  const leave = useLeaveGuard(stale === null && dirty, onClose);
  const inventory = runtime.inventory;
  return (
    <>
      <StepDialog
        title={tn('repair.action.waitForParts')}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size={picking ? 'md' : 'sm'}
        testId="repair.desk.waitForParts"
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.action.waitForParts')}
              variant="primary"
              onClick={submit}
              busy={runner.busy}
              disabled={stale !== null}
              data-testid="repair.desk.waitForParts.submit"
            />
          </>
        }
      >
        <TextArea
          label={tn('repair.work.partsNote')}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          autoFocus
          data-testid="repair.desk.waitForParts.note"
        />
        {!canPickPart || inventory === undefined ? null : (
          <div className="mt-4 flex flex-col gap-2" data-testid="repair.desk.waitForParts.part">
            <p className="text-small text-text-muted">{tn('repair.work.awaitedPartOptional')}</p>
            {part === null ? null : (
              <div className="flex items-center gap-3">
                <p
                  className="min-w-0 flex-1 text-body font-semibold text-text"
                  data-testid="repair.desk.waitForParts.part.name"
                >
                  {part.name}
                </p>
                <Button
                  label={t('core.action.delete')}
                  variant="dangerText"
                  onClick={() => setPart(null)}
                  data-testid="repair.desk.waitForParts.part.remove"
                />
              </div>
            )}
            {picking ? (
              <InventoryRuntimeProvider runtime={inventory}>
                <AwaitedPartSearch
                  device={device}
                  pickedId={part?.itemId ?? null}
                  onPick={(row) => {
                    setPart({ itemId: row.id, name: row.name });
                    setPicking(false);
                  }}
                />
              </InventoryRuntimeProvider>
            ) : (
              <div>
                <Button
                  label={part === null ? tn('repair.work.pickPart') : t('core.action.change')}
                  variant="secondary"
                  size="sm"
                  onClick={() => setPicking(true)}
                  data-filled={part !== null}
                  data-testid="repair.desk.waitForParts.part.pick"
                />
              </div>
            )}
          </div>
        )}
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** The store's spareparts searched for the part a servisan or a booking needs; a click picks it. */
export function AwaitedPartSearch({
  device,
  pickedId,
  onPick,
  testId = 'repair.desk.waitForParts.pick',
}: {
  readonly testId?: string;
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
  readonly pickedId: string | null;
  readonly onPick: (row: ItemRow) => void;
}): React.JSX.Element {
  const search = usePartSearch(device);
  return (
    <PartSearchList
      search={search}
      device={device}
      pickedId={pickedId}
      onPick={onPick}
      onCode={(code) =>
        void search.partFor(code).then((part) => {
          if (part !== null) onPick(part);
        })
      }
      testId={testId}
    />
  );
}

// ── repair types ──────────────────────────────────────────────────────────────────────────────

/** What is being repaired, changed once the diagnosis shows it (the phone's RepairTypesStep). */
export function RepairTypesDialog({
  ticketId,
  stale,
  current,
  onDone,
  onSkip,
  onClose,
}: StepDialogProps & {
  readonly current: TicketDetailRow['repairTypes'];
  /** Asked before Selesai or the handover: goes on to it with none picked. */
  readonly onSkip?: (() => void) | undefined;
}): React.JSX.Element {
  const {
    runner,
    settings,
    choices,
    picked,
    setPicked,
    questions,
    grades,
    pickGrade,
    gradeError,
    submit,
    skip,
    saveLabel,
    hint,
  } = useRepairTypesPick({ ticketId, current }, { onDone, onUnchanged: onClose, onSkip });
  return (
    <StepDialog
      title={tn('repair.repairTypes.title')}
      runner={runner}
      stale={stale}
      onRequestClose={onClose}
      size="sm"
      testId="repair.desk.repairTypes"
      note={hint}
      footer={
        <>
          {skip === null ? (
            <CancelButton onClick={onClose} />
          ) : (
            <Button
              label={tn('repair.repairTypes.skip')}
              onClick={skip}
              disabled={runner.busy || stale !== null}
              data-testid="repair.desk.repairTypes.skip"
            />
          )}
          <Button
            label={saveLabel}
            variant="primary"
            onClick={submit}
            busy={runner.busy}
            disabled={hint !== null || stale !== null}
            data-testid="repair.desk.repairTypes.submit"
          />
        </>
      }
    >
      <QueryPanel query={settings} onRetry={() => undefined}>
        {() => (
          <div className="flex flex-col gap-3">
            <ChipGrid
              label={tn('repair.condition.repairTypes')}
              options={choices.map((option) => ({
                value: option.id,
                label: optionLabel('repairTypes', option),
              }))}
              isSelected={(id) => picked.includes(id)}
              onToggle={(id) => setPicked((ids) => toggled(ids, id))}
              testId="repair.desk.repairTypes.chips"
            />
            <GradePicker
              questions={questions}
              picks={grades}
              onPick={pickGrade}
              error={gradeError ? tn('repair.problem.grade') : undefined}
              testId="repair.desk.repairTypes.grade"
            />
            <p className="text-small text-text-muted">{tn('repair.warranty.fromPickup')}</p>
          </div>
        )}
      </QueryPanel>
    </StepDialog>
  );
}

/** Why a finished claim's phone came back, put right (the phone's ClaimReasonStep). */
export function ClaimReasonDialog({
  ticketId,
  claimOf,
  current,
  stale,
  onDone,
  onClose,
}: StepDialogProps & {
  readonly claimOf: string | null;
  readonly current: ClaimReason | null;
}): React.JSX.Element {
  const { runner, pick, submit } = useChangeClaimReason(
    { ticketId, claimOf, current },
    { onDone, onUnchanged: onClose },
  );
  return (
    <StepDialog
      title={tn('repair.claimReason.title')}
      runner={runner}
      stale={stale}
      onRequestClose={onClose}
      size="lg"
      testId="repair.desk.claimReason"
      note={pick.missing}
      footer={
        <>
          <CancelButton onClick={onClose} />
          <Button
            label={tn('repair.claimReason.save')}
            variant="primary"
            onClick={submit}
            busy={runner.busy}
            disabled={pick.missing !== null || stale !== null}
            data-testid="repair.desk.claimReason.submit"
          />
        </>
      }
    >
      <ClaimReasonPicker pick={pick} testId="repair.desk.claimReason.pick" />
    </StepDialog>
  );
}

// ── cancel (owners; the counter asks one) ───────────────────────────────────────────────────

/**
 * Cancel a servisan: the store's fee for its stage is filled in, the owner may change it, and the
 * reason is always required. The fee is what the customer signs for at handover. Someone who may
 * not cancel, or not at a fee that far below the store's, asks an owner instead (`onAsked`).
 */
export function CancelDialog({
  ticketId,
  stale,
  finished,
  workStarted,
  price,
  claimOf,
  downPayment,
  discounted,
  onDone,
  onAsked,
  onClose,
}: StepDialogProps & {
  /** Whether it was finished (`finishedRepair`): it is then cancelled down from its price. */
  readonly finished: boolean;
  readonly workStarted: boolean;
  /** The agreed repair price, which the store's fee never goes above. */
  readonly price: number;
  /** The discounts standing on the servisan, which a smaller fee counts with against a limit. */
  readonly discounted: number;
  /** Paid in so far: what is above the fee goes back at pickup. */
  readonly downPayment: number;
  /** The servisan this one is a warranty claim on, if it is one: then it is free to cancel. */
  readonly claimOf: string | null;
  readonly onAsked: () => void;
}): React.JSX.Element {
  const [reason, setReason] = useState('');
  // Undefined until the owner chooses to change it; the store's fee applies until then.
  const [fee, setFee] = useState<number | null | undefined>(undefined);
  const changing = fee !== undefined;
  const cancel = useCancelTicket(
    { ticketId, finished, workStarted, price, claimOf, downPayment, discounted },
    { fee, reason },
    { onDone, onAsked },
  );
  const { runner, fees, standard, charged, changed, complete, asking, room } = cancel;

  const leave = useLeaveGuard(
    stale === null && (reason.trim() !== '' || fee !== undefined),
    onClose,
  );
  return (
    <>
      <StepDialog
        title={cancel.title}
        description={cancel.consequence}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        testId="repair.desk.cancel"
        note={complete ? null : cancel.hint}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={cancel.submitLabel}
              variant={asking ? 'primary' : 'danger'}
              onClick={cancel.submit}
              busy={runner.busy}
              disabled={!complete || stale !== null}
              data-testid="repair.desk.cancel.submit"
            />
          </>
        }
      >
        {cancel.partsOut === null ? null : (
          <div className="mb-4" data-testid="repair.desk.cancel.partsOut">
            <Banner tone="warning" message={cancel.partsOut} />
          </div>
        )}
        <QueryPanel query={fees} onRetry={cancel.retry}>
          {() => (
            <div className="rounded-sm bg-surface-alt p-4" data-testid="repair.desk.cancel.fee">
              {/* One row, so the reason under it stays in view in the smallest window. */}
              {changing ? (
                <>
                  <MoneyField
                    label={tn('repair.cancel.feeInput')}
                    value={fee}
                    onChange={setFee}
                    autoFocus
                    data-testid="repair.desk.cancel.feeInput"
                  />
                  <p className="mt-1 text-small text-text-muted">{cancel.feeBasis}</p>
                </>
              ) : (
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-body font-semibold text-text">{tn('repair.cancel.fee')}</p>
                    <p className="text-small text-text-muted">{cancel.feeBasis}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <p
                      className="tabular text-title font-bold text-text"
                      data-testid="repair.desk.cancel.feeAmount"
                    >
                      {charged === null ? '–' : formatMoney(charged)}
                    </p>
                    <Button
                      label={tn('repair.cancel.changeFee')}
                      aria-label={tn('repair.cancel.changeFeeLabel')}
                      variant="text"
                      size="sm"
                      className="-mr-2"
                      onClick={() => setFee(standard ?? 0)}
                      data-testid="repair.desk.cancel.changeFee"
                    />
                  </div>
                </div>
              )}
              {!changing || room === null ? null : (
                <p
                  className="mt-1 text-small text-text-muted"
                  data-testid="repair.desk.cancel.limit"
                >
                  {tn('repair.hint.cancelLimit', { amount: formatMoney(room) })}
                </p>
              )}
            </div>
          )}
        </QueryPanel>
        <TextArea
          className="mt-4"
          label={tn('repair.cancel.reason')}
          hint={changed ? tn('repair.cancel.feeChangedHint') : undefined}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          data-testid="repair.desk.cancel.reason"
        />
        {cancel.askedBecause === null ? null : (
          <p className="mt-4 text-small text-text-muted" data-testid="repair.desk.cancel.asks">
            {cancel.askedBecause}
          </p>
        )}
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── undo a handover (owners) ────────────────────────────────────────────────────────────────

/** Take back a handover recorded by mistake: the phone is in the store again. A reason is required. */
export function UndoHandoverDialog({
  ticketId,
  stale,
  onDone,
  onAsked,
  onClose,
}: StepDialogProps & { readonly onAsked: () => void }): React.JSX.Element {
  const { runner, reason, setReason, complete, submit, asking, askedBecause, submitLabel } =
    useUndoHandover(ticketId, onDone, onAsked);
  const leave = useLeaveGuard(stale === null && complete, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.undoHandover.title')}
        description={tn('repair.undoHandover.explain')}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.undoHandover"
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={submitLabel}
              variant={asking ? 'primary' : 'danger'}
              onClick={submit}
              busy={runner.busy}
              disabled={!complete || stale !== null}
              data-testid="repair.desk.undoHandover.submit"
            />
          </>
        }
      >
        <TextArea
          label={tn('repair.undoHandover.reason')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          autoFocus
          data-testid="repair.desk.undoHandover.reason"
        />
        {askedBecause === null ? null : (
          <p
            className="mt-4 text-small text-text-muted"
            data-testid="repair.desk.undoHandover.asks"
          >
            {askedBecause}
          </p>
        )}
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── the promised day, and notes ─────────────────────────────────────────────────────────────

/** Another day for the phone, and telling the customer of it. */
export function ChangeReadyByDialog({
  ticket,
  now,
  stale,
  onDone,
  onClose,
}: Omit<StepDialogProps, 'ticketId' | 'onDone'> & {
  readonly ticket: TicketDetailRow;
  readonly now: () => number;
  readonly onDone: (moved: TicketDetailRow, tell: boolean) => void;
}): React.JSX.Element {
  const form = useChangeReadyBy(ticket, now, onDone);
  const { canTell } = form;
  const blocked = !form.complete || stale !== null;
  return (
    <StepDialog
      title={tn('repair.ticket.readyByTitle')}
      description={form.was ?? undefined}
      runner={form.runner}
      stale={stale}
      onRequestClose={onClose}
      testId="repair.desk.readyBy"
      footer={
        <>
          {canTell ? (
            <Button
              label={tn('repair.ticket.saveOnly')}
              onClick={() => form.save(false)}
              disabled={blocked || form.runner.busy}
              data-testid="repair.desk.readyBy.saveOnly"
            />
          ) : (
            <CancelButton onClick={onClose} />
          )}
          <Button
            label={canTell ? tn('repair.ticket.saveAndTell') : t('core.action.save')}
            variant="primary"
            onClick={() => form.save(canTell)}
            busy={form.runner.busy}
            disabled={blocked}
            data-testid="repair.desk.readyBy.submit"
          />
        </>
      }
    >
      <ChoiceList
        label={tn('repair.ticket.readyByTitle')}
        options={form.options}
        value={form.picked}
        onChange={form.pick}
        testId="repair.desk.readyBy.day"
        testIdPerOption
      />
    </StepDialog>
  );
}

/** Catat telepon: did the customer answer, and what they said. */
export function LogCallDialog({
  ticketId,
  phones,
  stale,
  onDone,
  onClose,
}: StepDialogProps & {
  /** The customer's numbers, one or two. */
  readonly phones: readonly string[];
}): React.JSX.Element {
  const form = useLogCall(ticketId, phones, onDone);
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.call.title')}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.logCall"
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={t('core.action.save')}
              variant="primary"
              onClick={form.submit}
              busy={form.runner.busy}
              disabled={!form.complete || stale !== null}
              data-testid="repair.desk.logCall.submit"
            />
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {phones.length > 1 ? (
            <ChoiceList
              label={tn('repair.call.phone')}
              options={form.phones}
              value={form.phone}
              onChange={form.setPhone}
              testId="repair.desk.logCall.phone"
              testIdPerOption
            />
          ) : null}
          <Segmented
            label={tn('repair.call.title')}
            options={form.options}
            value={form.answered}
            onChange={form.setAnswered}
            testId="repair.desk.logCall.answered"
          />
        </div>
        <TextArea
          className="mt-4"
          label={tn('repair.call.note')}
          rows={2}
          value={form.note}
          onChange={(event) => form.setNote(event.target.value)}
          data-testid="repair.desk.logCall.note"
        />
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** What the shop broke while repairing the phone, and what it costs the shop. */
export function ShopDamageDialog({
  ticket,
  stale,
  onDone,
  onClose,
}: Omit<StepDialogProps, 'ticketId'> & {
  readonly ticket: TicketDetailRow;
}): React.JSX.Element {
  const form = useShopDamage(ticket, onDone);
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.damage.title')}
        description={tn('repair.damage.explain')}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.shopDamage"
        note={
          form.removing
            ? {
                id: 'repair.desk.shopDamage.question',
                text: tn('repair.damage.removeAsk'),
                tone: 'question',
              }
            : form.hint
        }
        footer={
          form.removing ? (
            <>
              <Button
                label={t('core.action.back')}
                onClick={form.keep}
                disabled={form.runner.busy}
                data-testid="repair.desk.shopDamage.keep"
              />
              <Button
                label={tn('repair.damage.removeYes')}
                variant="danger"
                onClick={form.remove}
                aria-describedby="repair.desk.shopDamage.question"
                busy={form.runner.busy}
                disabled={stale !== null}
                data-testid="repair.desk.shopDamage.removeYes"
              />
            </>
          ) : (
            <>
              {form.recorded ? (
                <Button
                  label={tn('repair.damage.remove')}
                  variant="dangerText"
                  onClick={form.askRemove}
                  disabled={form.runner.busy || stale !== null}
                  data-testid="repair.desk.shopDamage.remove"
                />
              ) : null}
              <CancelButton onClick={leave.requestClose} />
              <Button
                label={t('core.action.save')}
                variant="primary"
                onClick={form.submit}
                busy={form.runner.busy}
                disabled={!form.changed || stale !== null}
                data-testid="repair.desk.shopDamage.submit"
              />
            </>
          )
        }
      >
        <div className="flex flex-col gap-4">
          <TextArea
            label={tn('repair.damage.what')}
            placeholder={tn('repair.damage.whatHint')}
            value={form.what}
            onChange={(event) => form.setWhat(event.target.value)}
            maxLength={MAX_SHOP_DAMAGE}
            autoFocus
            data-testid="repair.desk.shopDamage.what"
          />
          <MoneyField
            label={tn('repair.damage.cost')}
            value={form.cost}
            onChange={form.setCost}
            data-testid="repair.desk.shopDamage.cost"
          />
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** What the customer agreed to, asked once the phone is here: a risk is often found on looking. */
export function AgreeRisksDialog({
  ticket,
  stale,
  onDone,
  onClose,
}: Omit<StepDialogProps, 'ticketId'> & {
  readonly ticket: TicketDetailRow;
}): React.JSX.Element {
  const form = useAgreeRisks(ticket, onDone);
  const leave = useLeaveGuard(stale === null && form.changed, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.risks.title')}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        testId="repair.desk.agreeRisks"
        note={form.hint}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={t('core.action.save')}
              variant="primary"
              onClick={form.submit}
              busy={form.runner.busy}
              disabled={!form.changed || stale !== null}
              data-testid="repair.desk.agreeRisks.submit"
            />
          </>
        }
      >
        <AgreedRisksFields
          value={form.value}
          onChange={form.setValue}
          testId="repair.desk.agreeRisks"
        />
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** A note for whoever works on the phone or meets its customer next. */
export function AddNoteDialog({
  ticketId,
  stale,
  onDone,
  onClose,
}: StepDialogProps): React.JSX.Element {
  const form = useAddNote(ticketId, onDone);
  const leave = useLeaveGuard(stale === null && form.complete, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.action.addNote')}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.addNote"
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={t('core.action.save')}
              variant="primary"
              onClick={form.submit}
              busy={form.runner.busy}
              disabled={!form.complete || stale !== null}
              data-testid="repair.desk.addNote.submit"
            />
          </>
        }
      >
        <TextArea
          label={tn('repair.ticket.noteField')}
          rows={4}
          value={form.note}
          onChange={(event) => form.setNote(event.target.value)}
          autoFocus
          data-testid="repair.desk.addNote.note"
        />
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── Lepas HP (owners) ───────────────────────────────────────────────────────────────────────

/** Let go of a finished phone nobody collected: why, and a photo of it. Final, so it says so. */
export function ReleaseDeviceDialog({
  ticketId,
  waited,
  stale,
  onDone,
  onClose,
}: StepDialogProps & {
  /** Whole days the phone waited uncollected; null when its customer gives it to the shop. */
  readonly waited: number | null;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const givenUp = waited === null;
  const release = useReleaseDevice(ticketId, givenUp, onDone);
  const { runner, reason, setReason, photo, setPhoto, signature, complete, submit } = release;
  const signatureState = usePhotoState(signature === null ? null : capturedThumbnailRef(signature));
  const leave = useLeaveGuard(stale === null && release.dirty, onClose);
  const photoState = usePhotoState(photo === null ? null : capturedThumbnailRef(photo));
  const media = useCapture(runner);
  const takePhoto = (): void => {
    void media
      .capture(() => runtime.capturePhoto({ title: tn('repair.release.photo') }))
      .then((captured) => {
        if (captured !== undefined && captured !== null) setPhoto(captured.mediaRef);
      });
  };
  return (
    <>
      <StepDialog
        title={tn(givenUp ? 'repair.action.giveToShop' : 'repair.release.title')}
        description={
          waited === null
            ? tn('repair.release.givenExplain')
            : tn('repair.release.explain', { days: waited })
        }
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.release"
        note={release.missing}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn(givenUp ? 'repair.release.givenAction' : 'repair.action.release')}
              variant="danger"
              onClick={submit}
              busy={runner.busy}
              disabled={!complete || stale !== null}
              data-testid="repair.desk.release.submit"
            />
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {givenUp ? null : (
            <TextArea
              label={tn('repair.release.reason')}
              placeholder={tn('repair.release.reasonHint')}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              autoFocus
              data-testid="repair.desk.release.reason"
            />
          )}
          <div className="grid grid-cols-2 gap-4">
            <CaptureTile
              label={tn('repair.release.photo')}
              actionLabel={tn(photo === null ? 'repair.photo.take' : 'repair.photo.retake')}
              state={photo === null ? null : photoState}
              labels={photoLabels()}
              onCapture={takePhoto}
              testId="repair.desk.release.photo"
            />
            {givenUp ? (
              <CaptureTile
                label={tn('repair.handover.signature')}
                actionLabel={tn(
                  signature === null ? 'repair.handover.sign' : 'repair.handover.signAgain',
                )}
                state={signature === null ? null : signatureState}
                labels={photoLabels()}
                icon={Signature}
                whole
                onCapture={() =>
                  void media
                    .capture(() =>
                      runtime.captureSignature({ title: tn('repair.handover.signature') }),
                    )
                    .then((captured) => {
                      if (captured !== undefined && captured !== null) {
                        release.setSignature(captured.mediaRef);
                      }
                    })
                }
                testId="repair.desk.release.signature"
              />
            ) : null}
          </div>
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── repair elsewhere (Servis di luar) ───────────────────────────────────────────────────────

/** The phone leaves for someone else to repair: who takes it, their number, and a photo of it. */
export function SendDeviceOutDialog({
  ticketId,
  stale,
  onDone,
  onClose,
}: StepDialogProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const form = useSendDeviceOut(ticketId, onDone);
  const { runner, photo } = form;
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  const photoState = usePhotoState(photo === null ? null : capturedThumbnailRef(photo));
  const media = useCapture(runner);
  const testId = 'repair.desk.sendOut';
  const takePhoto = (): void => {
    void media
      .capture(() => runtime.capturePhoto({ title: tn('repair.outside.photo') }))
      .then((captured) => {
        if (captured !== undefined && captured !== null) form.setPhoto(captured.mediaRef);
      });
  };
  return (
    <>
      <StepDialog
        title={tn('repair.outside.title')}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId={testId}
        note={form.missing}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.outside.submit')}
              variant="primary"
              onClick={form.submit}
              busy={runner.busy}
              disabled={form.missing !== null || stale !== null}
              data-testid={`${testId}.submit`}
            />
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {form.places.length === 0 ? null : (
            <Segmented
              label={tn('repair.storeJob.who')}
              options={form.places}
              value={form.place}
              onChange={form.setPlace}
              testId={`${testId}.place`}
            />
          )}
          {form.place === 'store' ? (
            <div className="flex flex-col gap-2">
              <p className="text-small font-semibold text-text">{tn('repair.storeJob.which')}</p>
              <ChipGrid
                label={tn('repair.storeJob.which')}
                options={form.shops.map(({ id, name }) => ({ value: id, label: name }))}
                isSelected={(id) => id === form.store}
                onToggle={(id) => form.setStore(id === form.store ? null : id)}
                testId={`${testId}.stores`}
              />
            </div>
          ) : (
            <>
              {form.known.length === 0 ? null : (
                <div className="flex flex-col gap-2">
                  <p className="text-small font-semibold text-text">{tn('repair.outside.known')}</p>
                  <ChipGrid
                    label={tn('repair.outside.known')}
                    options={form.known.map(({ name }) => ({ value: name, label: name }))}
                    isSelected={(name) => name === form.to}
                    onToggle={(name) => form.pick(name === form.to ? null : name)}
                    skipTab
                    testId={`${testId}.known`}
                  />
                </div>
              )}
              <TextField
                label={tn('repair.outside.name')}
                value={form.to}
                onChange={(event) => form.setTo(event.target.value)}
                maxLength={200}
                autoComplete="off"
                autoFocus
                data-testid={`${testId}.name`}
              />
              <TextField
                label={tn('repair.outside.phone')}
                value={form.phone}
                onChange={(event) => form.setPhone(event.target.value)}
                inputMode="tel"
                autoComplete="off"
                error={form.phoneError}
                data-testid={`${testId}.phone`}
              />
            </>
          )}
          <div className="grid grid-cols-2 gap-4">
            <CaptureTile
              label={tn('repair.outside.photo')}
              actionLabel={tn(photo === null ? 'repair.photo.take' : 'repair.photo.retake')}
              state={photo === null ? null : photoState}
              labels={photoLabels()}
              onCapture={takePhoto}
              testId={`${testId}.photo`}
            />
          </div>
          <TextArea
            label={tn('repair.outside.note')}
            placeholder={tn('repair.outside.noteHint')}
            value={form.note}
            onChange={(event) => form.setNote(event.target.value)}
            data-testid={`${testId}.note`}
          />
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** The phone is back in the store, with what whoever had it said of it. */
export function TakeDeviceBackDialog({
  ticketId,
  stale,
  onDone,
  onClose,
  from,
  storeJob,
}: StepDialogProps & {
  /** The repair by another of the business's stores it comes back from; null for anyone else. */
  readonly storeJob: StoreJobOut | null;
  /** Which phone and from whom (`outsideFrom`); null while the servisan is not read. */
  readonly from: string | null;
}): React.JSX.Element {
  const { runner, cost, missing, bill, note, setNote, dirty, submit } = useTakeDeviceBack(
    ticketId,
    storeJob,
    onDone,
  );
  const leave = useLeaveGuard(stale === null && dirty, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.outside.backTitle')}
        description={
          <>
            {from === null ? null : <span className="block font-semibold text-text">{from}</span>}
            {tn('repair.outside.backExplain')}
          </>
        }
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="md"
        testId="repair.desk.takeBack"
        note={missing}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.outside.backSubmit')}
              variant="primary"
              onClick={submit}
              busy={runner.busy}
              disabled={missing !== null || stale !== null}
              data-testid="repair.desk.takeBack.submit"
            />
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {bill === null ? (
            <OutsidePriceField form={cost} titled testId="repair.desk.takeBack.cost" />
          ) : (
            <div className="flex flex-col gap-1" data-testid="repair.desk.takeBack.bill">
              <p className="text-small font-semibold text-text">
                {tn('repair.outside.cost.title')}
              </p>
              {bill.amount === null ? null : (
                <p className="text-title font-semibold text-text">{bill.amount}</p>
              )}
              <p className="text-small text-text-muted">{bill.note}</p>
            </div>
          )}
          <TextArea
            label={tn('repair.outside.backNote')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            data-testid="repair.desk.takeBack.note"
          />
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** Whether the outside technician asks anything for the repair, and how much. */
function OutsidePriceField({
  form,
  titled,
  testId,
}: {
  readonly form: OutsidePriceForm;
  /** Named over its choices, where the dialog is not about it alone. */
  readonly titled: boolean;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {titled ? (
          <p className="text-small font-semibold text-text">{tn('repair.outside.cost.title')}</p>
        ) : null}
        <ChipGrid
          label={tn('repair.outside.cost.title')}
          options={form.choices}
          isSelected={(value) => value === form.choice}
          onToggle={(value) => form.setChoice(value === form.choice ? null : value)}
          testId={`${testId}.choice`}
        />
      </div>
      {form.choice === 'asks' ? (
        <MoneyField
          label={tn('repair.outside.costAmount')}
          value={form.amount}
          onChange={form.setAmount}
          autoFocus
          data-testid={`${testId}.amount`}
        />
      ) : null}
    </div>
  );
}

/** What an outside technician asks for one repair, filled in after the phone came back. */
export function OutsidePriceDialog({
  ticketId,
  job,
  stale,
  onDone,
  onClose,
}: StepDialogProps & { readonly job: OutsideJob }): React.JSX.Element {
  const { runner, form, dirty, submit } = usePriceOutsideJob(ticketId, job, onDone);
  const leave = useLeaveGuard(stale === null && dirty, onClose);
  const testId = 'repair.desk.outsidePrice';
  return (
    <>
      <StepDialog
        title={tn('repair.outside.cost.title')}
        description={job.technician}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId={testId}
        note={form.missing}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.outside.costSave')}
              variant="primary"
              onClick={submit}
              busy={runner.busy}
              disabled={form.missing !== null || stale !== null}
              data-testid={`${testId}.submit`}
            />
          </>
        }
      >
        <OutsidePriceField form={form} titled={false} testId={`${testId}.cost`} />
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── HP hilang (owners) ──────────────────────────────────────────────────────────────────────

/** Close a servisan whose phone is gone: why, and how the customer was settled. Final, so it says so. */
export function MarkLostDialog({
  ticketId,
  facts,
  stale,
  onDone,
  onClose,
}: StepDialogProps & {
  readonly facts: LostFacts;
}): React.JSX.Element {
  const lost = useMarkLost(ticketId, facts, onDone);
  const { runner, reason, setReason, settlement, setSettlement, complete, submit } = lost;
  const leave = useLeaveGuard(stale === null && lost.dirty, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.lost.title')}
        description={tn('repair.lost.explain')}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.lost"
        note={complete ? null : tn('repair.hint.reason')}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.lost.submit')}
              variant="danger"
              onClick={submit}
              busy={runner.busy}
              disabled={!complete || stale !== null}
              data-testid="repair.desk.lost.submit"
            />
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {lost.outside === null ? null : (
            <div data-testid="repair.desk.lost.outside">
              <Banner tone="warning" message={lost.outside} />
            </div>
          )}
          <TextArea
            label={tn('repair.lost.reason')}
            placeholder={tn('repair.lost.reasonHint')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            autoFocus
            data-testid="repair.desk.lost.reason"
          />
          <TextArea
            label={tn('repair.lost.settlement')}
            placeholder={tn('repair.lost.settlementHint')}
            hint={lost.owed ?? undefined}
            value={settlement}
            onChange={(event) => setSettlement(event.target.value)}
            data-testid="repair.desk.lost.settlement"
          />
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── Buka lagi (owners) ──────────────────────────────────────────────────────────────────────

/** Take a cancel back, with why: the bill it removes and the status it returns to. */
export function ReopenCancelledDialog({
  ticket,
  stale,
  onDone,
  onClose,
}: Omit<StepDialogProps, 'ticketId'> & {
  readonly ticket: TicketDetailRow;
}): React.JSX.Element {
  const { runner, explain, reason, setReason, complete, submit } = useReopenCancelled(
    ticket,
    onDone,
  );
  const leave = useLeaveGuard(stale === null && complete, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.reopen.title')}
        description={explain}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.reopenCancelled"
        note={complete ? null : tn('repair.hint.reason')}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.action.reopenCancelled')}
              variant="primary"
              onClick={submit}
              busy={runner.busy}
              disabled={!complete || stale !== null}
              data-testid="repair.desk.reopenCancelled.submit"
            />
          </>
        }
      >
        <TextArea
          label={tn('repair.reopen.reason')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          autoFocus
          data-testid="repair.desk.reopenCancelled.reason"
        />
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── change a cancelled servisan's fee (owners) ──────────────────────────────────────────────

/**
 * Set a cancelled servisan's fee afterwards, e.g. when a phone was handed over and paid on another
 * device after the cancel: the bill follows the new fee, charging or giving back the difference.
 */
export function ChangeCancelFeeDialog({
  stale,
  ticket,
  current,
  paid,
  onDone,
  onAsked,
  onClose,
}: StepDialogProps & {
  readonly ticket: CancelFeeTicket;
  /** The fee standing now. */
  readonly current: number;
  /** Paid in so far, which the new fee is settled against. */
  readonly paid: number;
  /** A manager beyond their limit asked an owner instead. */
  readonly onAsked: () => void;
}): React.JSX.Element {
  const [fee, setFee] = useState<number | null>(current);
  const [reason, setReason] = useState('');
  const form = useChangeCancelFee({ ticket, current, paid }, { fee, reason }, { onDone, onAsked });
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  return (
    <>
      <StepDialog
        title={endFeeLabel(ticket)}
        description={form.explain}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.cancelFee"
        note={form.complete ? null : form.hint}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={form.submitLabel}
              variant="primary"
              onClick={form.submit}
              busy={form.runner.busy}
              disabled={!form.complete || stale !== null}
              data-testid="repair.desk.cancelFee.submit"
            />
          </>
        }
      >
        <MoneyField
          label={tn('repair.cancelFee.input')}
          value={fee}
          onChange={setFee}
          autoFocus
          data-testid="repair.desk.cancelFee.feeInput"
        />
        {form.refund === null ? null : (
          <p className="mt-2 text-small text-text-muted" data-testid="repair.desk.cancelFee.refund">
            {form.refund}
          </p>
        )}
        <TextArea
          className="mt-4"
          label={tn('repair.cancelFee.reason')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          data-testid="repair.desk.cancelFee.reason"
        />
        {form.askedBecause === null ? null : (
          <p className="mt-4 text-small text-text-muted" data-testid="repair.desk.cancelFee.asks">
            {form.askedBecause}
          </p>
        )}
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── correct what intake wrote down ──────────────────────────────────────────────────────────

/**
 * Put right the customer, the phone, the complaint or what was left with it, in intake's own
 * fields. Only what differs is saved, and the history keeps what it was.
 */
export function CorrectDetailsDialog({
  ticket,
  stale,
  onDone,
  onClose,
}: Omit<StepDialogProps, 'ticketId'> & { readonly ticket: TicketDetailRow }): React.JSX.Element {
  const form = useCorrectDetails(ticket, {
    onDone,
    onUnchanged: onClose,
    // The first field to fix may be below the fold of the dialog: take the counter to it.
    onProblems: () =>
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>('[data-testid="repair.desk.correct"] [aria-invalid="true"]')
          ?.focus(),
      ),
  });
  const { runner, settings, draft, update, reason, setReason, options, problemText, submit } = form;
  const handedOver = ticket.returnedAt !== null;
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.correct.title')}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="lg"
        testId="repair.desk.correct"
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.correct.save')}
              variant="primary"
              onClick={submit}
              busy={runner.busy}
              disabled={stale !== null || options === null}
              data-testid="repair.desk.correct.submit"
            />
          </>
        }
      >
        <QueryPanel query={settings} onRetry={() => undefined}>
          {() =>
            options === null ? null : (
              <div className="flex flex-col gap-6 @container">
                {/* The slip signed at a handover (since taken back) names this customer and phone. */}
                {handedOver ? (
                  <p className="text-body text-text-muted">
                    {tn('repair.correct.handedOverLocked')}
                  </p>
                ) : (
                  <>
                    <section className="flex flex-col gap-3">
                      <h3 className="text-heading font-semibold text-text">
                        {tn(INTAKE_STEP_KEY.customer)}
                      </h3>
                      <CustomerFields
                        draft={draft}
                        update={update}
                        nameError={problemText('customerName')}
                        phoneError={problemText('customerPhone')}
                        other={{ error: problemText('otherPhone') }}
                        currentCustomerId={ticket.customerId}
                      />
                    </section>
                    <section className="flex flex-col gap-3">
                      <h3 className="text-heading font-semibold text-text">
                        {tn(INTAKE_STEP_KEY.device)}
                      </h3>
                      {/* A claim is for its servisan's phone: the rule refuses another one. */}
                      {ticket.claimOfTicketId === null ? (
                        <DeviceFields
                          draft={draft}
                          update={update}
                          options={options}
                          brandError={problemText('deviceBrand')}
                          modelError={problemText('deviceModel')}
                          imeiError={problemText('deviceImei')}
                          lockError={problemText('screenLock')}
                        />
                      ) : (
                        <p className="text-body text-text-muted">
                          {tn('repair.correct.claimDevice')}
                        </p>
                      )}
                    </section>
                  </>
                )}
                <section className="flex flex-col gap-4">
                  <h3 className="text-heading font-semibold text-text">
                    {tn(INTAKE_STEP_KEY.condition)}
                  </h3>
                  <TextArea
                    label={tn('repair.condition.complaint')}
                    value={draft.complaint}
                    onChange={(event) => update({ complaint: event.target.value })}
                    error={problemText('complaint')}
                    rows={2}
                    data-testid="repair.desk.correct.complaint"
                  />
                  <AccessoryChips draft={draft} update={update} accessories={options.accessories} />
                </section>
                <TextField
                  label={tn('repair.correct.reason')}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={500}
                  data-testid="repair.desk.correct.reason"
                />
              </div>
            )
          }
        </QueryPanel>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

// ── assign ──────────────────────────────────────────────────────────────────────────────────

type TechnicianLoad = TechnicianChoice;

/** Each technician with how many repairs they hold; a press gives them the servisan. */
function TechnicianList({
  query,
  onRetry,
  currentTechnicianId,
  busy,
  onPick,
}: {
  readonly query: Parameters<typeof QueryPanel<readonly TechnicianLoad[]>>[0]['query'];
  readonly onRetry: () => void;
  readonly currentTechnicianId: string | null;
  readonly busy: boolean;
  readonly onPick: (tech: TechnicianLoad) => void;
}): React.JSX.Element {
  return (
    <QueryPanel query={query} onRetry={onRetry}>
      {(rows) =>
        rows.length === 0 ? (
          <p className="text-body text-text-muted">{tn('repair.assign.none')}</p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {rows.map((tech) => {
              const current = tech.id === currentTechnicianId;
              return (
                <li key={tech.id}>
                  <button
                    type="button"
                    onClick={() => onPick(tech)}
                    disabled={busy}
                    aria-current={current || undefined}
                    data-testid={`repair.desk.assign.${tech.id}`}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-2 text-left hover:bg-surface-alt disabled:cursor-wait"
                  >
                    <Avatar userId={tech.id} name={tech.name} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-body font-semibold text-text">{tech.name}</span>
                        {/* The one the counter is shown first; nothing is given out by itself. */}
                        {tech.suggested ? (
                          <Chip
                            icon={CircleCheck}
                            tone="success"
                            label={tn('repair.assign.suggested')}
                          />
                        ) : null}
                      </span>
                      <span className="block text-small text-text-muted">
                        {technicianFacts(tech)}
                      </span>
                    </span>
                    {current ? <Check size={20} className="text-success" aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )
      }
    </QueryPanel>
  );
}

export function AssignDialog({
  ticketId,
  stale,
  currentTechnicianId,
  repairTypes,
  now,
  onDone,
  onClose,
}: StepDialogProps & {
  readonly currentTechnicianId: string | null;
  /** The servisan's repair types, by id: who takes them is shown first. */
  readonly repairTypes: readonly string[];
  /** The screen's clock: who is at work today. */
  readonly now: number;
}): React.JSX.Element {
  const { runner, technicians, retry, assign } = useAssignTechnician(
    { ticketId, currentTechnicianId, repairTypes, now },
    onDone,
  );

  return (
    <StepDialog
      title={tn(currentTechnicianId === null ? 'repair.action.assign' : 'repair.action.reassign')}
      runner={runner}
      stale={stale}
      onRequestClose={onClose}
      size="sm"
      testId="repair.desk.assign"
      footer={<CancelButton onClick={onClose} />}
    >
      <TechnicianList
        query={technicians}
        onRetry={retry}
        currentTechnicianId={currentTechnicianId}
        busy={runner.busy}
        onPick={(tech) => assign(tech.id)}
      />
    </StepDialog>
  );
}

/** The servisan ticked on the board, all to one technician. */
export function AssignManyDialog({
  tickets,
  now,
  onDone,
  onClose,
}: {
  readonly tickets: readonly BulkRow[];
  /** The screen's clock: who is at work today. */
  readonly now: number;
  readonly onDone: (outcome: BulkOutcome) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { bulk, technicians, retry, assign } = useAssignMany(tickets, now, onDone);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tn('repair.bulk.assignTitle', { count: tickets.length })}
      closeLabel={t('core.action.close')}
      size="sm"
      footer={<CancelButton onClick={onClose} />}
      testId="repair.desk.assignMany"
    >
      <TechnicianList
        query={technicians}
        onRetry={retry}
        currentTechnicianId={null}
        busy={bulk.busy}
        onPick={assign}
      />
    </Dialog>
  );
}

// ── price changes ───────────────────────────────────────────────────────────────────────────

/** A whole row to press, that leads on to the next dialog. */
const PICK_ROW =
  'flex w-full items-center justify-between gap-4 rounded-sm border border-border px-3 py-2 text-left text-body text-text hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary';

/**
 * A new price line after intake. The counter changes the price and answers whether the customer
 * already agreed as the save itself ("Setuju" / "Belum"); a technician only proposes it. A discount
 * the counter may not give (or not that large) goes to an owner instead (`onAsked`), and asks the
 * customer once it is approved.
 */
export function PriceChangeDialog({
  ticketId,
  stale,
  mode,
  discounted,
  total,
  onDone,
  onAsked,
  onReduce,
  onCorrect = null,
  onOffer = null,
  onClose,
}: Omit<StepDialogProps, 'onDone'> & {
  readonly onDone: (said: PriceChangeDone) => void;
  readonly mode: 'change' | 'propose';
  /** What the discounts already on the servisan take off; a limit counts them too. */
  readonly discounted: number;
  /** The agreed total now, which the line is added to. */
  readonly total: number;
  /** Set where a discount may be asked of an owner (changing the price, not proposing it). */
  readonly onAsked?: (() => void) | undefined;
  /** Opens "Kurangi tagihan" for this servisan, offered when the new total is below its bill. */
  readonly onReduce?: ((amount: number) => void) | undefined;
  /** Opens the correction of a price already on it instead; null with none to put right. */
  readonly onCorrect?: (() => void) | null;
  /** Opens the offer of a few prices to pick from; null once the servisan has a price. */
  readonly onOffer?: (() => void) | null;
}): React.JSX.Element {
  const [kind, setKind] = useState<PriceKind>('part');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const form = usePriceChange(
    { ticketId, mode, discounted, total },
    { kind, description, amount, reason },
    { onDone, onAsked, onReduce },
  );
  const testId = `repair.desk.price.${mode}`;
  const blocked = !form.complete || stale !== null;

  const leave = useLeaveGuard(
    stale === null && (description.trim() !== '' || amount !== null || reason.trim() !== ''),
    onClose,
  );
  // Rarely needed, so it comes after the list's own prices, or at the form's end where it has none:
  // beside the hint there, so it takes no line of its own.
  const besideHint = form.listed.length === 0 && mode === 'change';
  const offerLink =
    onOffer === null ? null : (
      <Button
        label={tn('repair.price.choicesAsk')}
        variant="text"
        size="sm"
        className={besideHint ? '-my-2 -mr-2 shrink-0' : '-my-2 -ml-2 self-start'}
        onClick={() => leave.leaveFor(onOffer)}
        data-testid={`${testId}.offer`}
      />
    );
  return (
    <>
      <StepDialog
        title={form.title}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        testId={testId}
        note={
          form.reduce !== null
            ? null
            : form.small !== null
              ? { id: `${testId}.question`, text: form.small.text, tone: 'question' }
              : form.deciding
                ? {
                    id: `${testId}.question`,
                    text: tn('repair.price.alreadyAgreed'),
                    tone: 'question',
                  }
                : form.hint
        }
        footer={
          form.reduce !== null ? (
            // Below a charged bill, the way on is lowering the bill itself.
            <>
              <CancelButton onClick={leave.requestClose} />
              <Button
                label={form.reduceLabel}
                variant="primary"
                onClick={form.reduce}
                data-testid={`${testId}.reduce`}
              />
            </>
          ) : form.small !== null ? (
            <SmallPriceAnswers
              small={form.small}
              busy={form.runner.busy}
              disabled={blocked}
              testId={testId}
            />
          ) : form.deciding ? (
            <>
              <Button
                label={tn('repair.action.applyUnconfirmed')}
                onClick={() => form.submit(false)}
                aria-describedby={`${testId}.question`}
                disabled={blocked || form.runner.busy}
                data-testid={`${testId}.unconfirmed`}
              />
              <Button
                label={tn('repair.action.agreedYes')}
                variant="primary"
                onClick={() => form.submit(true)}
                aria-describedby={`${testId}.question`}
                busy={form.runner.busy}
                disabled={blocked}
                data-testid={`${testId}.agreed`}
              />
            </>
          ) : (
            <>
              <CancelButton onClick={leave.requestClose} />
              <Button
                label={form.sendLabel}
                variant="primary"
                onClick={() => form.submit(true)}
                busy={form.runner.busy}
                disabled={blocked}
                data-testid={`${testId}.submit`}
              />
            </>
          )
        }
      >
        <div className="flex flex-col gap-4">
          {onCorrect === null ? null : (
            <Button
              label={tn('repair.price.correctAsk')}
              variant="text"
              size="sm"
              className="-my-2 -ml-2 self-start"
              onClick={() => leave.leaveFor(onCorrect)}
              data-testid={`${testId}.correct`}
            />
          )}
          {form.listed.length === 0 ? null : (
            // Checked at Rp 0, its first price comes from the list: one click fills the line.
            <div role="group" aria-labelledby={`${testId}.listed.title`}>
              <p
                id={`${testId}.listed.title`}
                className="mb-1 text-small font-semibold text-text-muted"
              >
                {tn('repair.price.fromList')}
              </p>
              <div className="divide-y divide-border rounded-sm border border-border">
                {form.listed.map((line) => {
                  const picked = description === line.description && amount === line.amount;
                  return (
                    <button
                      key={line.key}
                      type="button"
                      aria-pressed={picked}
                      onClick={() => {
                        setKind(line.kind);
                        setDescription(line.description);
                        setAmount(line.amount);
                      }}
                      data-testid={`${testId}.listed.${line.key}`}
                      className={`flex w-full items-center justify-between gap-4 px-3 py-2 text-left text-body hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary ${picked ? 'bg-surface-alt font-semibold text-primary' : 'text-text'}`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {/* A fixed slot, so picking one never moves the names. */}
                        <span className="w-4 shrink-0">
                          {picked ? <Check size={16} aria-hidden /> : null}
                        </span>
                        {line.description}
                      </span>
                      <span className="tabular shrink-0">{formatMoney(line.amount)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {form.listed.length === 0 ? null : offerLink}
          {form.lastPaid === null ? null : (
            <LastPaidNote fact={form.lastPaid} testId={`${testId}.lastPaid`} />
          )}
          <Segmented
            label={tn('repair.desk.priceKind')}
            options={form.kinds.map((value) => ({ value, label: tn(PRICE_KIND_KEY[value]) }))}
            value={kind}
            onChange={setKind}
            testId={`${testId}.kind`}
          />
          <div className="grid grid-cols-[minmax(0,1fr)_180px] gap-4">
            <TextField
              label={tn('repair.price.description')}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              autoFocus
              data-testid={`${testId}.description`}
            />
            <MoneyField
              label={form.amountLabel}
              value={amount}
              onChange={setAmount}
              data-testid={`${testId}.amount`}
            />
          </div>
          {form.totalLine === null ? null : (
            <p className="tabular font-semibold text-text" data-testid={`${testId}.newTotal`}>
              {form.totalLine}
            </p>
          )}
          <TextArea
            label={tn('repair.price.reason')}
            rows={2}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            data-testid={`${testId}.reason`}
          />
          {form.limitLine === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.discountLimit`}>
              {form.limitLine}
            </p>
          )}
          {form.belowBillLine !== null ? (
            <p className="text-small text-warning" data-testid={`${testId}.belowBill`}>
              {form.belowBillLine}
            </p>
          ) : form.billLine === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.billed`}>
              {form.billLine}
            </p>
          )}
          {form.askedBecause !== null ? (
            <p className="text-small text-text-muted" data-testid={`${testId}.asks`}>
              {form.askedBecause}
            </p>
          ) : mode === 'change' && form.belowBillLine === null && form.small === null ? (
            <div className="flex items-center justify-between gap-4">
              <p className="min-w-0 text-small text-text-muted">{tn('repair.price.waitsHint')}</p>
              {besideHint ? offerLink : null}
            </div>
          ) : null}
          {form.listed.length === 0 && !besideHint ? offerLink : null}
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** Which of a servisan's prices was typed wrong (Harga salah ketik?). */
export function PriceToCorrectDialog({
  stale,
  lines,
  onPick,
  onClose,
}: Pick<StepDialogProps, 'stale' | 'onClose'> & {
  readonly lines: readonly QuoteLineRow[];
  readonly onPick: (line: QuoteLineRow) => void;
}): React.JSX.Element {
  const runner = useActionRunner();
  return (
    <StepDialog
      title={tn('repair.price.correctPick')}
      runner={runner}
      stale={stale}
      onRequestClose={onClose}
      size="sm"
      testId="repair.desk.price.pick"
      footer={<CancelButton onClick={onClose} />}
    >
      <div className="flex flex-col gap-2">
        {lines.map((line) => (
          <button
            key={line.id}
            type="button"
            onClick={() => onPick(line)}
            data-testid={`repair.desk.price.pick.${line.id}`}
            className={PICK_ROW}
          >
            <span className="min-w-0">{line.description}</span>
            <span className="tabular shrink-0">{formatMoney(line.amount)}</span>
          </button>
        ))}
      </div>
    </StepDialog>
  );
}

/** A mistyped price put right on its own line; the history keeps what it was. */
export function PriceCorrectionDialog({
  ticketId,
  stale,
  line,
  discounted,
  total,
  onDone,
  onAsked,
  onReduce,
  onClose,
}: StepDialogProps & {
  /** The price as it read when the dialog opened. */
  readonly line: QuoteLineRow;
  /** What the price drops already on the servisan take off; a limit counts them too. */
  readonly discounted: number;
  readonly total: number;
  /** A lower price beyond this person asked an owner instead. */
  readonly onAsked: () => void;
  readonly onReduce: (amount: number) => void;
}): React.JSX.Element {
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState(() => tn('repair.price.correctReason'));
  const form = usePriceCorrection(
    { ticketId, line, discounted, total },
    { amount, reason },
    { onDone, onAsked, onReduce },
  );
  const testId = 'repair.desk.price.correct';
  const blocked = !form.complete || stale !== null;
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.price.correctTitle')}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        size="sm"
        testId={testId}
        note={
          form.small === null
            ? form.hint
            : { id: `${testId}.question`, text: form.small.text, tone: 'question' }
        }
        footer={
          form.small !== null ? (
            <SmallPriceAnswers
              small={form.small}
              busy={form.runner.busy}
              disabled={blocked}
              testId={testId}
            />
          ) : (
            <>
              <CancelButton onClick={leave.requestClose} />
              {form.reduce === null ? (
                <Button
                  label={form.submitLabel}
                  variant="primary"
                  onClick={form.submit}
                  busy={form.runner.busy}
                  disabled={blocked}
                  data-testid={`${testId}.submit`}
                />
              ) : (
                <Button
                  label={form.reduceLabel}
                  variant="primary"
                  onClick={form.reduce}
                  data-testid={`${testId}.reduce`}
                />
              )}
            </>
          )
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-4 text-body text-text">
            <p className="min-w-0">{line.description}</p>
            <p className="tabular shrink-0">{formatMoney(line.amount)}</p>
          </div>
          <MoneyField
            label={tn('repair.price.correctAmount')}
            value={amount}
            onChange={setAmount}
            autoFocus
            data-testid={`${testId}.amount`}
          />
          {form.totalLine === null ? null : (
            <div className="flex flex-col gap-1">
              <p className="tabular font-semibold text-text" data-testid={`${testId}.newTotal`}>
                {form.totalLine}
              </p>
              {form.note === null ? null : (
                <p className="text-small text-text-muted" data-testid={`${testId}.note`}>
                  {form.note}
                </p>
              )}
            </div>
          )}
          {form.belowBillLine === null ? null : (
            <p className="text-small text-warning" data-testid={`${testId}.belowBill`}>
              {form.belowBillLine}
            </p>
          )}
          <TextArea
            label={tn('repair.price.reason')}
            rows={2}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            data-testid={`${testId}.reason`}
          />
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/**
 * The counter decides a waiting price change with the customer's answer as the choice itself:
 * agreed and applied, or declined. A change never counts without the customer's yes.
 */
export function ProposalDialog({
  ticketId,
  stale,
  line,
  total,
  onDone,
  onClose,
}: StepDialogProps & {
  readonly line: QuoteLineRow;
  /** The agreed total now, so the change reads as what the customer will pay. */
  readonly total: number;
}): React.JSX.Element {
  const [note, setNote] = useState('');
  const { runner, small, mayApply, decide } = useDecideProposal({ ticketId, line }, note, onDone);
  const leave = useLeaveGuard(stale === null && note.trim() !== '', onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.price.proposalTitle')}
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        testId="repair.desk.proposal"
        note={{
          id: 'repair.desk.proposal.question',
          text: small?.text ?? tn('repair.price.customerAgrees'),
          tone: 'question',
        }}
        footer={
          small !== null ? (
            <SmallPriceAnswers
              small={small}
              busy={runner.busy}
              disabled={stale !== null}
              testId="repair.desk.proposal"
            />
          ) : (
            <>
              <Button
                label={tn('repair.action.declinePrice')}
                onClick={() => decide('declined')}
                aria-describedby="repair.desk.proposal.question"
                disabled={runner.busy || stale !== null}
                data-testid="repair.desk.proposal.decline"
              />
              <Button
                label={tn('repair.action.agreeApply')}
                variant="primary"
                onClick={() => decide('agreed')}
                aria-describedby="repair.desk.proposal.question"
                busy={runner.busy}
                disabled={!mayApply || stale !== null}
                data-testid="repair.desk.proposal.agree"
              />
            </>
          )
        }
      >
        <div className="rounded-sm bg-surface-alt p-4">
          <div data-testid="repair.desk.proposal.price">
            <p className="text-small text-text-muted">{tn(PRICE_KIND_KEY[line.kind])}</p>
            <p className="text-body font-semibold text-text">{line.description}</p>
            <p
              className="tabular mt-1 text-title font-bold text-text"
              data-testid="repair.desk.proposal.amount"
            >
              {formatMoney(line.amount)}
            </p>
            {/* An extra zero shows here, where the customer hears it: 1.500.000 → 3.500.000. */}
            <p
              className="tabular mt-1 text-body text-text"
              data-testid="repair.desk.proposal.newTotal"
            >
              {tn('repair.price.newTotal', {
                from: formatMoney(total),
                to: formatMoney(total + line.amount),
              })}
            </p>
          </div>
          {line.reason === null ? null : (
            <>
              <p className="mt-3 text-small text-text-muted">{tn('repair.price.changeReason')}</p>
              <p className="text-body text-text">{line.reason}</p>
            </>
          )}
        </div>
        {mayApply ? null : (
          <p className="mt-3 text-small text-warning">{tn('repair.hint.discountOwner')}</p>
        )}
        <TextField
          className="mt-4"
          label={tn('repair.price.decisionNote')}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          data-testid="repair.desk.proposal.note"
        />
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** Two or three prices for the customer to pick from, a grade to a row or each named by hand. */
export function OfferPricesDialog({
  ticketId,
  stale,
  onDone,
  onClose,
}: StepDialogProps): React.JSX.Element {
  const form = useOfferPrices(ticketId, onDone);
  const leave = useLeaveGuard(stale === null && form.dirty, onClose);
  const testId = 'repair.desk.offerPrices';
  const blocked = !form.complete || stale !== null;
  return (
    <>
      <StepDialog
        title={tn('repair.price.choicesTitle')}
        runner={form.runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        testId={testId}
        note={
          form.small === null
            ? form.hint
            : { id: `${testId}.question`, text: form.small.text, tone: 'question' }
        }
        footer={
          form.small !== null ? (
            <SmallPriceAnswers
              small={form.small}
              busy={form.runner.busy}
              disabled={blocked}
              testId={testId}
            />
          ) : (
            <>
              <CancelButton onClick={leave.requestClose} />
              <Button
                label={tn('repair.action.saveChoices')}
                variant="primary"
                onClick={form.submit}
                busy={form.runner.busy}
                disabled={blocked}
                data-testid={`${testId}.submit`}
              />
            </>
          )
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            {form.title === null ? null : (
              <p className="text-body font-semibold text-text">{form.title}</p>
            )}
            <p className="text-body text-text-muted">{form.help}</p>
          </div>
          {form.loading
            ? null
            : form.fields.map((field, index) => (
                <div
                  key={field.key}
                  className={
                    field.label === null ? 'grid grid-cols-[minmax(0,1fr)_180px] gap-4' : undefined
                  }
                >
                  {field.label !== null ? null : (
                    <TextField
                      label={tn('repair.price.choiceName', { number: index + 1 })}
                      value={field.name}
                      onChange={(event) => form.setName(field.key, event.target.value)}
                      maxLength={200}
                      autoFocus={index === 0}
                      data-testid={`${testId}.${field.key}.name`}
                    />
                  )}
                  <MoneyField
                    label={field.label ?? tn('repair.price.amount')}
                    value={field.amount}
                    onChange={(amount) => form.setAmount(field.key, amount)}
                    data-testid={`${testId}.${field.key}.amount`}
                  />
                </div>
              ))}
        </div>
      </StepDialog>
      {leave.confirm}
    </>
  );
}

/** Which of the prices offered the customer picks, or none of them. */
export function PickPriceDialog({
  ticketId,
  stale,
  choices,
  total,
  onDone,
  onClose,
}: Omit<StepDialogProps, 'onDone'> & {
  readonly onDone: (said: string) => void;
  readonly choices: readonly QuoteLineRow[];
  /** The agreed total now, which the picked price is added to. */
  readonly total: number;
}): React.JSX.Element {
  const form = useDecideChoice({ ticketId, choices, total }, onDone);
  return (
    <StepDialog
      title={tn(form.refusing ? 'repair.price.choicesDeclineAsk' : 'repair.price.choicesPick')}
      runner={form.runner}
      stale={stale}
      onRequestClose={onClose}
      testId="repair.desk.pickPrice"
      note={
        form.refusing
          ? {
              id: 'repair.desk.pickPrice.question',
              text: tn('repair.price.choicesDeclineMeans'),
              tone: 'question',
            }
          : form.hint
      }
      footer={
        form.refusing ? (
          <>
            <Button
              label={t('core.action.back')}
              onClick={form.keep}
              disabled={form.runner.busy}
              data-testid="repair.desk.pickPrice.keep"
            />
            <Button
              label={tn('repair.action.declineChoicesYes')}
              variant="primary"
              onClick={form.declineAll}
              aria-describedby="repair.desk.pickPrice.question"
              busy={form.runner.busy}
              disabled={stale !== null}
              data-testid="repair.desk.pickPrice.declineAll"
            />
          </>
        ) : (
          <>
            <Button
              label={tn('repair.action.declineChoices')}
              onClick={form.askRefuse}
              disabled={form.runner.busy || stale !== null}
              data-testid="repair.desk.pickPrice.none"
            />
            <Button
              label={tn('repair.action.pickChoice')}
              variant="primary"
              onClick={form.agree}
              busy={form.runner.busy}
              disabled={form.pickedId === null || stale !== null}
              data-testid="repair.desk.pickPrice.agree"
            />
          </>
        )
      }
    >
      {form.refusing ? null : (
        <>
          <ChoiceList
            label={tn('repair.price.choicesPick')}
            options={form.options.map((option) => ({
              value: option.id,
              label: option.label,
              amount: option.amount,
            }))}
            value={form.pickedId}
            onChange={form.pick}
            testId="repair.desk.pickPrice.choice"
          />
          {form.totalLine === null ? null : (
            <p className="tabular mt-4 font-semibold text-text">{form.totalLine}</p>
          )}
        </>
      )}
    </StepDialog>
  );
}

// ── handover ────────────────────────────────────────────────────────────────────────────────

type HandoverDialogProps = StepDialogProps & {
  readonly now: () => number;
  /**
   * What the checklist is made of (whether it was repaired, what was left with it), and what the
   * customer is billed, paid already and gets back through each method.
   */
  readonly ticket: Pick<
    TicketDetailRow,
    | 'location'
    | 'outcome'
    | 'peripherals'
    | 'unrepairableReason'
    | 'location'
    | 'quoteTotal'
    | 'cancelFee'
    | 'reduced'
    | 'downPayment'
    | 'paymentsReadable'
    | 'customerId'
    | 'customerPhone'
    | 'refunds'
    | 'claimOfTicketId'
    | 'ticketNumber'
    | 'deviceBrand'
    | 'deviceModel'
    | 'customerName'
    | 'forStore'
  >;
  readonly customerName: string;
};

/**
 * Giving the device back: the checklist gone through with the customer (anything not ticked needs a
 * note), the payment, then a photo of the handover and the customer's signature, both required.
 * The amount shown is what the customer owes and signs for: the price on a repaired phone, the
 * cancellation fee on a cancelled one.
 */
export function HandoverDialog(props: HandoverDialogProps): React.JSX.Element {
  return (
    <UnreadFields>
      <HandoverStep {...props} />
    </UnreadFields>
  );
}

function HandoverStep({
  now,
  ticket,
  ticketId,
  stale,
  customerName,
  onDone,
  onClose,
}: HandoverDialogProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const unread = useHasUnread();
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const [signature, setSignature] = useState<MediaRef | null>(null);
  const [note, setNote] = useState('');
  const [collectedBy, setCollectedBy] = useState<string | null>(null);
  const handover = useHandoverForm(
    ticketId,
    ticket,
    { photo, signature, note, collectedBy, now },
    onDone,
  );
  const photoWarning = useHandoverPhotoWarning(ticketId, photo);
  // The warning arrives a moment after the photo, under it: bring it into sight once.
  const warningRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (photoWarning !== null) warningRef.current?.scrollIntoView({ block: 'nearest' });
  }, [photoWarning]);
  const { runner, accounts, balance, due, qris, payment, checks, changeCheck } = handover;
  const bon = bonNotice(payment);
  const cancelled = ticket.outcome === 'cancelled';
  const { downPayment, reduced } = ticket;
  /** The price, or a cancelled servisan's fee, before any reduction (shown beneath it). */
  const amount = amountOwed(ticket) + reduced;
  const split = balance.kind === 'refund' ? ticket.refunds : [];
  const leave = useLeaveGuard(stale === null && (handover.touched || unread), onClose);
  const photoState = usePhotoState(photo === null ? null : capturedThumbnailRef(photo));
  const signatureState = usePhotoState(signature === null ? null : capturedThumbnailRef(signature));

  const media = useCapture(runner);
  const capture = (
    take: () => Promise<{ readonly mediaRef: MediaRef } | null>,
    keep: (ref: MediaRef) => void,
  ): void => {
    void media.capture(take).then((captured) => {
      if (captured !== undefined && captured !== null) keep(captured.mediaRef);
    });
  };
  const complete = handover.ready && !unread;
  const submit = handover.submit;

  return (
    <>
      <StepDialog
        title={tn('repair.handover.title')}
        // Which phone it is, as the phone app shows it: a customer with two ready names both.
        description={
          <span data-testid="repair.desk.handover.phone">
            {`${ticket.deviceBrand} ${ticket.deviceModel} · ${ticket.ticketNumber}`}
          </span>
        }
        runner={runner}
        stale={stale}
        onRequestClose={leave.requestClose}
        testId="repair.desk.handover"
        note={complete || unread ? null : tn(handover.hint)}
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={tn('repair.action.handover')}
              variant="primary"
              onClick={submit}
              busy={media.busy}
              disabled={!complete || stale !== null}
              data-testid="repair.desk.handover.submit"
            />
          </>
        }
      >
        <div className="rounded-sm bg-surface-alt p-4">
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0">
              <p className="text-small text-text-muted">{customerName}</p>
              <p className="text-body font-semibold text-text">
                {cancelled ? endFeeLabel(ticket) : tn('repair.price.total')}
              </p>
            </div>
            <p
              className="tabular text-title font-bold text-text"
              data-testid="repair.desk.handover.total"
            >
              <RollingText value={amount}>
                {cancelled ? cancelFeeText(amount) : formatMoney(amount)}
              </RollingText>
            </p>
          </div>
          {(downPayment ?? 0) === 0 && reduced === 0 ? null : (
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border pt-2 text-body">
              {reduced === 0 ? null : (
                <>
                  <dt className="text-text-muted">{tn('repair.price.reduced')}</dt>
                  <dd
                    className="tabular text-right text-text"
                    data-testid="repair.desk.handover.reduced"
                  >
                    {formatMoney(-reduced)}
                  </dd>
                </>
              )}
              {downPayment === null || downPayment === 0 ? null : (
                <>
                  {/* The DP and anything paid at this counter already (a QR): all of it is paid. */}
                  <dt className="text-text-muted">{tn('repair.price.paid')}</dt>
                  <dd className="tabular text-right text-text">
                    <RollingText value={downPayment}>{formatMoney(-downPayment)}</RollingText>
                  </dd>
                </>
              )}
              {split.length === 0 ? (
                <>
                  <dt className="font-semibold text-text">
                    {tn(balanceLabelKey(balance.kind, false))}
                  </dt>
                  <dd
                    className="tabular text-right font-semibold text-text"
                    data-testid="repair.desk.handover.balance"
                  >
                    <RollingText value={balance.kind === 'due' ? balance.amount : -balance.amount}>
                      {formatMoney(balance.amount)}
                    </RollingText>
                  </dd>
                </>
              ) : (
                split.map((refund) => (
                  <Fragment key={refund.account}>
                    <dt className="font-semibold text-text">{refundLabel(refund, 'screen')}</dt>
                    <dd
                      className="tabular text-right font-semibold text-text"
                      data-testid={`repair.desk.handover.refund.${refund.account}`}
                    >
                      {formatMoney(refund.amount)}
                    </dd>
                  </Fragment>
                ))
              )}
            </dl>
          )}
        </div>
        {cancelled ? (
          <p className="mt-2 text-small text-text-muted">{tn('repair.handover.cancelled')}</p>
        ) : null}
        {handover.free !== null && handover.free.access.kind !== 'waiting' && stale === null ? (
          <section className="mt-4" data-testid="repair.desk.handover.free">
            <h3 className="mb-2 text-body font-semibold text-text">{tn('repair.handover.free')}</h3>
            {handover.free.access.kind === 'ask' ? (
              <TextArea
                label={tn('repair.handover.freeReason')}
                rows={2}
                value={handover.free.reason}
                onChange={(event) => handover.free?.setReason(event.target.value)}
                data-testid="repair.desk.handover.freeReason"
              />
            ) : null}
            {freeHandoverLines(handover.free.access).map((line) => (
              <p
                key={line.id}
                className="mt-2 text-small text-text-muted"
                data-testid={`repair.desk.handover.free.${line.id}`}
              >
                {line.text}
              </p>
            ))}
            {handover.free.access.kind === 'ask' ? (
              <Button
                className="mt-3"
                label={ta('approvals.action.ask')}
                variant="secondary"
                size="sm"
                disabled={handover.free.reason.trim() === '' || runner.busy}
                onClick={() => {
                  const free = handover.free;
                  if (free !== null) void runner.run(free.ask);
                }}
                data-testid="repair.desk.handover.askFree"
              />
            ) : null}
          </section>
        ) : null}
        {checks.lines.length === 0 || stale !== null ? null : (
          <section className="mt-4" data-testid="repair.desk.handover.checks">
            <h3 className="mb-2 text-body font-semibold text-text">
              {tn('repair.handover.checks')}
            </h3>
            <ChipGrid
              label={tn('repair.handover.checks')}
              options={checks.lines.map((line) => ({
                value: `${line.kind}:${line.item}`,
                label: handoverLineLabel(line),
              }))}
              isSelected={(key) =>
                checks.lines.some((l) => `${l.kind}:${l.item}` === key && l.done)
              }
              onToggle={(key) => {
                const line = checks.lines.find((l) => `${l.kind}:${l.item}` === key);
                if (line !== undefined) checks.toggle(line);
              }}
              testIdOf={(key) => `repair.desk.handover.check.${key.replace(':', '.')}`}
            />
          </section>
        )}
        {due > 0 && stale === null ? (
          <section className="mt-4" data-testid="repair.desk.handover.payment">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h3 className="text-body font-semibold text-text">{tn('repair.handover.payment')}</h3>
              {!payment.canPayLater ? null : (
                <Button
                  edge="end"
                  label={tn(payment.unpaid ? 'repair.handover.payNow' : 'repair.handover.payLater')}
                  variant="text"
                  size="sm"
                  onClick={() => {
                    // A refusal of the other way to settle no longer applies.
                    runner.clearError();
                    payment.togglePayLater();
                  }}
                  data-testid="repair.desk.handover.payLater"
                />
              )}
            </div>
            {payment.unpaid && !payment.payingPart ? null : (
              <PaymentLines
                lines={payment.lines}
                entry={payment.entry}
                partial={payment.unpaid}
                optional={payment.unpaid}
                deposit={payment.deposit}
                accounts={accounts}
                onChange={payment.setLines}
                newKey={payment.newKey}
                qris={payment.qris}
                testId="repair.desk.handover.pay"
              />
            )}
            {payment.unpaid ? (
              <div className={payment.payingPart ? 'mt-4' : undefined}>
                {bon === null ? null : (
                  <div className="mb-3" data-testid="repair.desk.handover.bon">
                    <Banner tone={bon.tone} message={bon.text} />
                  </div>
                )}
                {payment.payingPart ? null : (
                  <div className="mb-2 flex">
                    <Button
                      edge="start"
                      label={tn('repair.handover.payPart')}
                      icon={Plus}
                      variant="text"
                      size="sm"
                      onClick={payment.payPart}
                      data-testid="repair.desk.handover.payPart"
                    />
                  </div>
                )}
                {payment.needsReason ? (
                  <TextArea
                    label={tn('repair.handover.payLaterReason')}
                    rows={2}
                    value={payment.unpaidReason}
                    onChange={(event) => payment.setUnpaidReason(event.target.value)}
                    data-testid="repair.desk.handover.unpaidReason"
                  />
                ) : null}
                {payLaterLines(payment).map((line) => (
                  <p
                    key={line.id}
                    className="mt-2 text-small text-text-muted"
                    data-testid={`repair.desk.handover.${line.id}`}
                  >
                    {line.text}
                  </p>
                ))}
                {payment.access.kind === 'ask' ? (
                  <Button
                    className="mt-3"
                    label={ta('approvals.action.ask')}
                    variant="secondary"
                    size="sm"
                    disabled={payment.unpaidReason.trim() === '' || runner.busy}
                    onClick={() => void runner.run(payment.askPayLater)}
                    data-testid="repair.desk.handover.askPayLater"
                  />
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}
        <div className="mt-4">
          {collectedBy === null ? null : (
            <TextField
              label={tn('repair.handover.collectedBy')}
              value={collectedBy}
              onChange={(event) => setCollectedBy(event.target.value)}
              autoFocus
              data-testid="repair.desk.handover.collectedBy"
            />
          )}
          <Button
            label={tn(
              collectedBy === null ? 'repair.handover.otherTaker' : 'repair.handover.customerTakes',
            )}
            variant="text"
            size="sm"
            edge="start"
            onClick={() => {
              setCollectedBy(collectedBy === null ? '' : null);
              // Whoever signed was not the one taking it.
              setSignature(null);
            }}
            data-testid="repair.desk.handover.otherTaker"
          />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-4">
          <CaptureTile
            label={tn('repair.handover.photo')}
            actionLabel={tn(photo === null ? 'repair.photo.take' : 'repair.photo.retake')}
            state={photo === null ? null : photoState}
            labels={photoLabels()}
            onCapture={() =>
              capture(() => runtime.capturePhoto({ title: tn('repair.handover.photo') }), setPhoto)
            }
            testId="repair.desk.handover.photo"
          />
          <CaptureTile
            label={handoverSignatureLabel(collectedBy)}
            actionLabel={tn(
              signature === null ? 'repair.handover.sign' : 'repair.handover.signAgain',
            )}
            state={signature === null ? null : signatureState}
            labels={photoLabels()}
            icon={Signature}
            whole
            onCapture={() =>
              capture(
                () => runtime.captureSignature({ title: handoverSignatureLabel(collectedBy) }),
                setSignature,
              )
            }
            testId="repair.desk.handover.signature"
          />
        </div>
        {photoWarning === null ? null : (
          <div className="mt-4" data-testid="repair.desk.handover.photoWarning" ref={warningRef}>
            <Banner tone="warning" message={tn(HANDOVER_PHOTO_WARNING_KEY[photoWarning])} />
          </div>
        )}
        <TextArea
          className="mt-3"
          label={tn(checks.noteNeeded ? 'repair.handover.noteNeeded' : 'repair.handover.note')}
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          data-testid="repair.desk.handover.note"
        />
      </StepDialog>
      {payment.qris.open !== null && qris.port !== undefined ? (
        <QrisDialog
          open={payment.qris.open}
          port={qris.port}
          canSimulate={canSimulateQris(runtime.hasPermission)}
          onPaid={payment.qris.paid}
          onRenew={payment.qris.renew}
          onTakeByHand={payment.qris.takeByHand}
          onCancel={payment.qris.cancelOpen}
          onClose={payment.qris.close}
          testId="repair.desk.handover.qris"
        />
      ) : null}
      {leave.confirm}
      <ChangeCheckDialog check={changeCheck} testId="repair.desk.handover" />
    </>
  );
}

// ── down payment ────────────────────────────────────────────────────────────────────────────

/**
 * Recording a down payment the customer left after intake, or (owners only) correcting one: the
 * same rules as the phone (`downPaymentEntry` and the commands), as one small dialog.
 */
export function DownPaymentDialog({
  ticketId,
  ticketNumber,
  stale,
  customerId,
  mode,
  current,
  total,
  onDone,
  onAsked,
  onClose,
}: StepDialogProps & {
  readonly ticketNumber: string;
  readonly customerId: string | null;
  readonly mode: DownPaymentMode;
  /** The down payment recorded now; null when none is. */
  readonly current: number | null;
  readonly total: number;
  /** A fix beyond this person was asked of an owner instead. */
  readonly onAsked: () => void;
}): React.JSX.Element {
  const [typed, setTyped] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const form = useDownPaymentForm(
    { ticketId, ticketNumber, customerId, mode, current, total },
    { typed, reason },
    { onDone, onAsked },
  );
  const { correcting, qris } = form;
  // A DP just paid by QR closes the form by itself; it is not out of date.
  const outdated = form.paid ? null : stale;
  const testId = `repair.desk.downPayment.${mode}`;
  const leave = useLeaveGuard(
    outdated === null && (typed !== null || reason.trim() !== ''),
    onClose,
  );
  return (
    <>
      <StepDialog
        title={form.title}
        runner={form.runner}
        stale={outdated}
        onRequestClose={leave.requestClose}
        size="sm"
        testId={testId}
        note={
          // A wrong amount is said under the amount; anything else missing is said here.
          form.amountError === undefined ? form.gapHint : null
        }
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={form.submitLabel}
              variant="primary"
              onClick={form.submit}
              busy={form.runner.busy}
              disabled={!form.complete || outdated !== null}
              data-testid={`${testId}.submit`}
            />
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            form.submit();
          }}
        >
          {mode !== 'record' && current !== null ? (
            <div className="flex items-baseline justify-between gap-4 rounded-sm bg-surface-alt px-4 py-3">
              <span className="text-body text-text-muted">{tn('repair.downPayment.current')}</span>
              <span className="tabular text-body font-semibold text-text">
                {formatMoney(current)}
              </span>
            </div>
          ) : null}
          <MoneyField
            label={tn(DOWN_PAYMENT_AMOUNT_KEY[mode])}
            hint={
              form.amountError !== undefined
                ? undefined
                : [
                    tn('repair.downPayment.ofTotal', { amount: formatMoney(total) }),
                    correcting ? tn('repair.downPayment.removeHint') : null,
                  ]
                    .filter((line) => line !== null)
                    .join('. ')
            }
            error={form.amountError}
            value={typed}
            onChange={setTyped}
            autoFocus
            data-testid={`${testId}.amount`}
          />
          <QrisNotes qris={qris} testId={testId} />
          {form.asksMethod ? (
            <PaymentMethodField
              accounts={form.accounts}
              deposit={form.deposit}
              account={form.method.account}
              reference={form.method.reference}
              onChange={form.setMethod}
              byQr={form.byQr}
              note={form.methodNote}
              testId={`${testId}.method`}
            />
          ) : null}
          {form.useQr === null ? null : (
            <Button
              label={tm('money.qris.useQr')}
              variant="text"
              size="sm"
              edge="start"
              className="self-start"
              onClick={form.useQr}
              data-testid={`${testId}.useQr`}
            />
          )}
          {form.wrongPayment === null ? null : (
            <div className="flex flex-col gap-1">
              <p aria-hidden className="text-small font-semibold text-text">
                {form.wrongPayment.label}
              </p>
              <Segmented
                label={form.wrongPayment.label}
                options={form.wrongPayment.options}
                value={form.wrongPayment.value}
                onChange={form.wrongPayment.onChange}
                testId={`${testId}.wrongPayment`}
              />
            </div>
          )}
          {form.changeLine === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.change`}>
              {form.changeLine}
            </p>
          )}
          {correcting ? (
            <TextArea
              label={tn('repair.downPayment.reason')}
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              data-testid={`${testId}.reason`}
            />
          ) : null}
          {form.limitLine === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.limit`}>
              {form.limitLine}
            </p>
          )}
          {form.withEarlierLine === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.withEarlier`}>
              {form.withEarlierLine}
            </p>
          )}
          {form.askedBecause === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.asks`}>
              {form.askedBecause}
            </p>
          )}
        </form>
      </StepDialog>
      {qris.open !== null && form.qrisPort !== undefined ? (
        <QrisDialog
          open={qris.open}
          port={form.qrisPort}
          canSimulate={form.canSimulate}
          onPaid={qris.paid}
          onRenew={qris.renew}
          onTakeByHand={qris.takeByHand}
          onCancel={qris.cancelOpen}
          onClose={qris.close}
          testId={`${testId}.qris`}
        />
      ) : null}
      {leave.confirm}
    </>
  );
}

// ── print ───────────────────────────────────────────────────────────────────────────────────

const SLIP_KEY: Readonly<Record<SlipPage, RepairKey>> = {
  intake: 'repair.print.intake',
  handover: 'repair.print.handover',
  travel: 'repair.print.travel',
};

/**
 * Printing a slip from the PC: which slip (once the bill exists), on the paper set for this PC, then
 * the same `outputSlip` the phone runs. A print the platform cannot confirm is asked about before it counts.
 */
export function PrintDialog({
  ticket,
  printing,
  onDone,
  onClose,
}: {
  readonly ticket: TicketDetailRow;
  readonly printing: RepairPrinting;
  readonly onDone: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const slips = printableSlips(ticket);
  // Once the phone is ready, the bill is what the counter is likeliest to print.
  const [slip, setSlip] = useState<SlipPage>(slips[slips.length - 1]!);
  const papers = deskPapers(printing);
  const { paper } = useDevicePaper(printing, papers);
  const { state: printers, choose } = useDevicePrinters(printing.printers);
  const [problem, catchProblem, clearProblem] = usePrinterProblem();
  const [asking, setAsking] = useState(false);
  const testId = 'repair.desk.print';
  // Where it will print, said before it does; no printer picked yet is said at once.
  const printer =
    printers.kind === 'ready'
      ? (printers.printers.find((p) => p.name === printers.chosen) ?? null)
      : null;
  const listed = printing.printers !== undefined && printers.kind === 'ready';
  const unpicked = listed && printers.chosen === null;
  // A printer unplugged since it was picked is said too, but printing stays possible: it may be back.
  const missing = listed && printers.chosen !== null && printer === null;
  // Nothing installed at all: there is nothing to pick here, so the dialog says what to do instead.
  const noneInstalled = listed && printers.printers.length === 0;
  // The paper comes out by itself once the printer is ready, so closing leads, not another print.
  const waiting = problem === 'waiting';
  const shownProblem =
    problem ?? (unpicked && !noneInstalled ? 'noPrinter' : missing ? 'printerMissing' : null);

  // A printer can take a while to answer, so the dialog may be closed first: how it went is then
  // said as a toast, and whatever step is open by now stays open.
  const say = useToast();
  const open = useLive();

  const print = (): void => {
    const output = (): Promise<SlipOutcome> =>
      outputSlip(runtime, printing, ticket, slip, papers, 'print').catch((error: unknown) => {
        if (!open.current) {
          const reason = error instanceof PrinterProblem ? error.reason : 'failed';
          say?.({
            message: tn(
              reason === 'waiting' ? 'repair.print.waitingNote' : PRINTER_PROBLEM_KEY[reason],
            ),
            tone: 'neutral',
            long: true,
          });
        }
        throw error;
      });
    void runner
      .run(() => catchProblem(output()))
      .then((outcome) => {
        if (!open.current) {
          if (outcome === 'done') say?.({ message: tn('repair.done.printed') });
        } else if (outcome === 'unconfirmed') setAsking(true);
        else if (outcome === 'done') onDone();
      });
  };
  const confirmPrinted = (): void => {
    setAsking(false);
    void runner
      .run(() => logSlipPrinted(runtime, ticket.id, slip))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };

  const printed = timesPrinted(ticket, slip);
  return (
    <>
      <StepDialog
        title={tn('repair.print.title')}
        runner={runner}
        stale={null}
        onRequestClose={onClose}
        size="sm"
        testId={testId}
        footer={
          waiting ? (
            <>
              <Button
                label={tn('repair.print.again')}
                variant="text"
                onClick={print}
                data-testid={`${testId}.again`}
              />
              <Button
                label={t('core.action.close')}
                variant="primary"
                onClick={onClose}
                data-testid={`${testId}.close`}
              />
            </>
          ) : (
            <>
              <CancelButton onClick={onClose} />
              <Button
                label={tn('repair.print.print')}
                icon={Printer}
                variant="primary"
                onClick={print}
                busy={runner.busy}
                disabled={unpicked}
                data-testid={`${testId}.submit`}
              />
            </>
          )
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            {slips.length > 1 ? (
              <Segmented
                label={tn('repair.print.slip')}
                options={slips.map((value) => ({ value, label: tn(SLIP_KEY[value]) }))}
                value={slip}
                onChange={setSlip}
                testId={`${testId}.slip`}
              />
            ) : (
              <p className="text-body font-semibold text-text">{tn(SLIP_KEY[slip])}</p>
            )}
            {printed === 0 ? null : (
              <p className="mt-2 text-small text-text-muted" data-testid={`${testId}.reprint`}>
                {tn('repair.print.reprint', { count: printed })}
              </p>
            )}
            {paper === null ? null : (
              <p className="mt-1 text-small text-text-muted" data-testid={`${testId}.paper`}>
                {printer === null
                  ? tn('repair.print.onPaper', { paper: paperLabel(paper) })
                  : tn('repair.print.onPrinter', {
                      printer: printer.label,
                      paper: paperLabel(paper),
                    })}
              </p>
            )}
          </div>
          {waiting ? (
            <Banner tone="warning" message={tn('repair.print.waiting')} />
          ) : (
            <PrinterProblemBanner
              problem={shownProblem}
              onDismiss={problem === null ? undefined : clearProblem}
            />
          )}
          {/* No printer yet, or the one picked is gone: picked right here, and kept for next time
              as in Settings, so the customer is not kept waiting on a trip there. */}
          {!(unpicked || missing) || printers.kind !== 'ready' ? null : noneInstalled ? (
            <Banner tone="danger" message={tn('repair.printer.none')} />
          ) : (
            <ChoiceList
              label={tn('repair.printer.printer')}
              options={printers.printers.map((p) => ({ value: p.name, label: p.label }))}
              value={null}
              onChange={(name) => {
                clearProblem();
                void choose(name);
              }}
              testId={`${testId}.printers`}
            />
          )}
        </div>
      </StepDialog>
      <ConfirmDialog
        open={asking}
        title={tn('repair.print.askTitle')}
        message={tn('repair.print.askMessage')}
        confirmLabel={tn('repair.print.askYes')}
        cancelLabel={tn('repair.print.askNo')}
        closeLabel={t('core.action.close')}
        onConfirm={confirmPrinted}
        onCancel={() => setAsking(false)}
        testId={`${testId}.ask`}
      />
    </>
  );
}
