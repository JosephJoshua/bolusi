/**
 * IntakeWizard — the counter's one-sitting intake as six short steps: customer, device, condition,
 * the intake photos, price and ready date, then a review that opens the ticket. Every step keeps its
 * input in one draft, published on each change so an idle lock never loses a half-done intake
 * (SEC-AUTH-08, the same retention notes uses) and released only when the user saves or discards.
 */

import { formatPhone, joinFactsWhole } from '@bolusi/i18n';

import { useReadyChoices } from '../ready-choices.js';
import { useIntakeDeposit, useIntakeDraft, useOpenTicket } from '../intake-draft.js';
import {
  useDropBooking,
  useKnownBookings,
  useKnownPhone,
  useSameCustomerAsk,
} from '../intake-known.js';
import { useIntakeHints } from '../intake-hints-view.js';
import { useIntakeLastPaid } from '../last-paid.js';
import { useListedQuote } from '../intake-prices.js';
import {
  Banner,
  ConfirmSheet,
  Fact,
  StepHeader,
  StepTransition,
  Text,
  color,
  space,
  type,
  useStepDirection,
} from '@bolusi/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  useActionRunner,
  useCapture,
  type DiscardGuard,
  type StepBack,
  type VideoMediaRef,
} from '../../screen-kit/index.js';

import { tn } from '../i18n.js';
import { usePriceKinds } from '../price-change.js';
import { INTAKE_STEP_KEY, optionLabel, intakeDownPaymentError } from '../labels.js';
import {
  INTAKE_STEPS,
  capturedThumbnailRef,
  claimWarrantyEnded,
  intakeDirty,
  intakeNeedsVideo,
  stepProblems,
  type IntakeDraft,
  INTAKE_PROBLEM_KEY,
  type IntakeProblem,
} from '../flows.js';
import { DEFAULT_INTAKE_OPTIONS, storeIntakeOptions } from '../intake-options.js';
import { FlowScreen, repairStyles, type RepairChrome } from './parts.js';
import { usePhotoBrowser } from './photos.js';
import { useOwnershipVideo } from '../ownership-video.js';
import {
  useIntakeOptionSettings,
  usePaymentAccounts,
  useRepairRuntime,
  useSendsMessages,
} from '../runtime.js';
import { useSmallPriceCheck } from '../small-price-check.js';

import { intakeTitle } from '../store-jobs-view.js';
import {
  ConditionStep,
  CustomerStep,
  DeviceStep,
  RefusedField,
  RefusedStepProvider,
  type RefusedStep,
  PhotosStep,
  PriceStep,
  ReviewStep,
} from './IntakeSteps.js';
import { useIntakePhotos, withPhotoProgress } from '../intake-photos.js';
import { withPart } from '../install-job.js';
import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { AwaitedPartPicker } from './TicketSteps.js';

/** Problems said on their own field rather than in the step's list. */
const FIELD_PROBLEMS: ReadonlySet<IntakeProblem> = new Set([
  'incompleteLine',
  'belowList',
  'installPart',
  'installFee',
  'installPartPrice',
  'downPaymentAboveTotal',
  'downPaymentDeposit',
  'downPaymentMethod',
  'downPaymentReference',
]);

export interface IntakeWizardProps {
  readonly chrome: RepairChrome;
  /** Read when the ticket is opened, so a wizard left open for hours still dates it correctly. */
  readonly now: () => number;
  readonly restoredDraft?: IntakeDraft | null | undefined;
  /** The colleague who started this intake, when it was not the person carrying on with it. */
  readonly startedBy?: string | null | undefined;
  readonly onDraftChange?: ((draft: IntakeDraft | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Hardware back moves one step back; at the first step it is the surface's leave (with confirm). */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onOpened: (ticketId: string) => void;
  /** Leaves the intake, kept as it is, for a servisan it names (the phone is in the store already). */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function IntakeWizard({
  chrome,
  now,
  restoredDraft,
  startedBy = null,
  onDraftChange,
  onRegisterDiscardGuard,
  onRegisterStepBack,
  onOpened,
  onOpenTicket,
  onCancel,
  testID = 'repair.intake',
}: IntakeWizardProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [showProblems, setShowProblems] = useState(false);
  /** New each time the step refuses to go on, so what it still needs comes into sight again. */
  const [refused, setRefused] = useState<object | null>(null);
  const { draft, setDraft, photosExpired, videoExpired } = useIntakeDraft(
    restoredDraft,
    (ticketId) => {
      onDraftChange?.(null);
      onOpened(ticketId);
    },
  );
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  // The store's lists, live: an owner's change that syncs in mid-intake shows at once, and the draft
  // keeps every answer the new lists still ask for. If the lists cannot be read the old built-in
  // ones stand in, and the command still checks the photos against the store's current list.
  const settings = useIntakeOptionSettings();
  const options = useMemo(
    () =>
      settings.status === 'ready' ? storeIntakeOptions(settings.data) : DEFAULT_INTAKE_OPTIONS,
    [settings],
  );

  const stepIndex = Math.min(draft.step, INTAKE_STEPS.length - 1);
  const step = INTAKE_STEPS[stepIndex]!;
  const stepFrom = useStepDirection(stepIndex);
  // Null while loading: a restored draft's DP method waits for them rather than becoming cash.
  const loadedAccounts = usePaymentAccounts();
  const accounts = loadedAccounts ?? [];
  const deposit = useIntakeDeposit(draft);
  const quote = useListedQuote(draft, setDraft, options, settings.status !== 'loading');
  const hints = useIntakeHints(draft, options, now);
  const ready = useReadyChoices(draft, options.readyBy, now());
  const same = useSameCustomerAsk(draft);
  const bookings = useKnownBookings(draft, setDraft, options, now);
  const dropBooking = useDropBooking(draft, setDraft, options);
  const knownPhone = useKnownPhone(draft);
  const lastPaid = useIntakeLastPaid(draft, options);
  const sendsMessages = useSendsMessages();
  const media = useCapture(runner);
  const goOn = useRef<() => void>(() => undefined);
  const taking = useIntakePhotos({
    draft,
    angles: options.photoAngles,
    setDraft,
    media,
    resume: () => goOn.current(),
  });
  const asked = stepProblems(draft, step, options, accounts, quote.floor, deposit, sendsMessages);
  const problems = step === 'photos' ? withPhotoProgress(asked, taking) : asked;
  const firstProblem = problems[0];
  const listedProblems = problems.filter(
    (problem) =>
      !FIELD_PROBLEMS.has(problem) &&
      !(step === 'condition' && problem === 'complaint') &&
      !(step === 'price' && problem === 'quoteLines'),
  );
  // The line under the list says why; the button says what to do about it.
  const mayDiscount = usePriceKinds().includes('discount');
  // The spareparts an installation sells, over the step while one is picked.
  const { inventory } = runtime;
  const picksPart = inventory?.hasPermission(INVENTORY_PERMISSION.read) === true;
  const [pickingPart, setPickingPart] = useState(false);
  const dirty = intakeDirty(draft);
  const update = (patch: Partial<IntakeDraft>): void => setDraft((d) => ({ ...d, ...patch }));
  // The review shows the photos as a strip that opens full screen, like a saved ticket.
  const photos = usePhotoBrowser(
    useMemo(
      () =>
        options.photoAngles.flatMap((angle) => {
          const ref = draft.photos[angle.id];
          return ref === undefined
            ? []
            : [
                {
                  key: angle.id,
                  label: optionLabel('photoAngles', angle),
                  group: tn('repair.photo.intake'),
                  ref: capturedThumbnailRef(ref),
                },
              ];
        }),
      [draft.photos, options.photoAngles],
    ),
    `${testID}.review.photos`,
  );

  // Write-through retention: every change, never on unmount (an unmount is what a lock looks like).
  useEffect(() => {
    onDraftChange?.(dirty ? draft : null);
  }, [dirty, draft, onDraftChange]);

  const requestLeave = (proceed: () => void): void => {
    if (!dirty) {
      onDraftChange?.(null);
      proceed();
      return;
    }
    setPendingLeave(() => proceed);
  };

  useEffect(() => {
    onRegisterDiscardGuard?.((proceed) => {
      if (!dirty) {
        onDraftChange?.(null);
        proceed();
        return;
      }
      setPendingLeave(() => proceed);
    });
    return () => onRegisterDiscardGuard?.(null);
  }, [dirty, onRegisterDiscardGuard, onDraftChange]);

  const goTo = (index: number): void => {
    setShowProblems(false);
    update({ step: index });
  };

  useEffect(() => {
    onRegisterStepBack?.(() => {
      if (pickingPart) {
        setPickingPart(false);
        return true;
      }
      if (photos.back()) return true;
      if (stepIndex === 0) return false;
      goTo(stepIndex - 1);
      return true;
    });
    return () => onRegisterStepBack?.(null);
  });

  const video = useOwnershipVideo();
  const needsVideo = intakeNeedsVideo(draft, options);
  const recordVideo =
    video.record === undefined
      ? undefined
      : (): void => {
          const record = video.record!;
          void media.capture(record).then((captured) => {
            if (captured === undefined || captured === null) return;
            setDraft((d) => ({ ...d, ownershipVideo: captured.videoRef }));
          });
        };
  const playVideo =
    video.play === undefined
      ? undefined
      : (ref: VideoMediaRef): void => void media.capture(() => video.play!(ref));
  // On the photos step the primary action walks round the phone: it takes the next missing shot,
  // then the ownership video when a picked type asks for one.
  const missingPhoto = step === 'photos' ? (taking.missing[0] ?? null) : null;
  const videoNext =
    step === 'photos' &&
    missingPhoto === null &&
    needsVideo &&
    draft.ownershipVideo === null &&
    recordVideo !== undefined;

  const openTicket = useOpenTicket(runner, now, (ticketId) => {
    onDraftChange?.(null);
    onOpened(ticketId);
  });
  const smallPrice = useSmallPriceCheck(draft.lines.map((line) => line.amount));
  const next = (): void => {
    if (missingPhoto !== null) {
      taking.take(taking.missing);
      return;
    }
    if (videoNext) {
      recordVideo();
      return;
    }
    if (problems.length > 0) {
      setShowProblems(true);
      setRefused({});
      return;
    }
    if (step === 'customer') {
      same.before(() => goTo(stepIndex + 1));
      return;
    }
    // "150" for 150 ribu is asked about once, before the review.
    if (step === 'price' && !smallPrice.passes()) return;
    if (step !== 'review') {
      goTo(stepIndex + 1);
      return;
    }
    if (loadedAccounts === null) return;
    // The last photos may still be being kept; one that was not is taken again first.
    if (!taking.settled()) return;
    if (taking.missing.length > 0 || taking.waiting) {
      goTo(INTAKE_STEPS.indexOf('photos'));
      setShowProblems(true);
      return;
    }
    openTicket(draft, options, accounts, deposit);
  };
  goOn.current = next;

  // Help for the step sits behind the header's info button, never as a line on the page.
  const stepHelp =
    step === 'photos'
      ? [tn('repair.photo.intakeHint'), needsVideo ? tn('repair.video.hint') : null]
          .filter((line) => line !== null)
          .join(' ')
      : draft.claimOf === null
        ? undefined
        : step === 'device'
          ? tn('repair.warrantyClaim.sameDevice')
          : tn('repair.warrantyClaim.intakeNote', { number: draft.claimOf.ticketNumber });
  const back = (): void => (stepIndex === 0 ? requestLeave(onCancel) : goTo(stepIndex - 1));
  const refusedFor = useMemo(
    (): RefusedStep | null =>
      refused === null || firstProblem === undefined
        ? null
        : { problem: firstProblem, token: refused },
    [refused, firstProblem],
  );
  const problemText = (problem: IntakeProblem): string | undefined =>
    showProblems && problems.includes(problem) ? tn(INTAKE_PROBLEM_KEY[problem]) : undefined;

  if (pickingPart && inventory !== undefined) {
    return (
      <InventoryRuntimeProvider runtime={inventory}>
        <AwaitedPartPicker
          chrome={chrome}
          device={draft.device}
          pickedId={null}
          sellTo={draft.customer.kind === 'existing' ? draft.customer.customerId : null}
          onPick={(part) => {
            update({ lines: withPart(draft.lines, part, tn('repair.price.installFee')) });
            // What the new lines still need is said at the next "Lanjut".
            setShowProblems(false);
            setPickingPart(false);
          }}
          onCancel={() => setPickingPart(false)}
          testID={`${testID}.pickPart`}
        />
      </InventoryRuntimeProvider>
    );
  }

  return (
    <RefusedStepProvider value={refusedFor}>
      <FlowScreen
        chrome={chrome}
        // Staff hand the phone over mid-intake: the colleague switches in here and carries on.
        account
        title={intakeTitle(draft)}
        dirty="asks"
        onBack={back}
        help={stepHelp}
        scrollKey={step}
        primaryLabel={
          missingPhoto !== null
            ? taking.missing.length > 1
              ? tn('repair.photo.takeAll')
              : tn('repair.photo.takeNext', { slot: optionLabel('photoAngles', missingPhoto) })
            : videoNext
              ? tn('repair.video.recordNext')
              : step === 'review'
                ? tn('repair.action.openTicket')
                : tn('repair.action.next')
        }
        onPrimary={next}
        // A price under the list waits on the line's own way back, so the button says why it waits.
        primaryDisabled={problems.includes('belowList')}
        primaryHint={tn(mayDiscount ? 'repair.hint.belowList' : 'repair.hint.belowListRestore')}
        asks={step === 'price' ? smallPrice.message : null}
        busy={media.busy || taking.holding}
        errorCode={runner.errorCode}
        onClearError={runner.clearError}
        overlay={
          pendingLeave === null ? (
            photos.overlay
          ) : (
            <ConfirmSheet
              title={tn('repair.intake.discardTitle')}
              message={tn('repair.intake.discardMessage')}
              confirmLabel={tn('repair.intake.discard')}
              onConfirm={() => {
                const proceed = pendingLeave;
                setPendingLeave(null);
                onDraftChange?.(null);
                proceed();
              }}
              cancelLabel={tn('repair.intake.keepEditing')}
              onCancel={() => setPendingLeave(null)}
              testID={`${testID}.discard`}
            />
          )
        }
        testID={testID}
      >
        <StepHeader
          step={stepIndex + 1}
          total={INTAKE_STEPS.length}
          progressLabel={tn('repair.intake.progress', {
            step: stepIndex + 1,
            total: INTAKE_STEPS.length,
          })}
          title={tn(INTAKE_STEP_KEY[step])}
          testID={`${testID}.header`}
        />
        <StepTransition from={stepFrom}>
          <View style={styles.body} testID={`${testID}.step.${step}`}>
            {startedBy === null ? null : (
              <Text style={[repairStyles.caption, styles.check]} testID={`${testID}.startedBy`}>
                {tn('repair.intake.startedBy', { name: startedBy })}
              </Text>
            )}
            {step === 'device' && draft.customer.kind === 'existing' ? (
              // Whose phone it is, for one started past the step that asks.
              <Text style={styles.customer} testID={`${testID}.device.customer`}>
                {joinFactsWhole([
                  draft.customer.name,
                  draft.customer.phone === null ? '' : formatPhone(draft.customer.phone),
                ])}
              </Text>
            ) : null}
            {photosExpired && step === 'photos' ? (
              <Text style={[repairStyles.warning, styles.check]} testID={`${testID}.photosExpired`}>
                {tn('repair.photo.expired')}
              </Text>
            ) : null}
            {videoExpired && step === 'photos' && draft.ownershipVideo === null ? (
              <Text style={[repairStyles.warning, styles.check]} testID={`${testID}.videoExpired`}>
                {tn('repair.video.expired')}
              </Text>
            ) : null}
            {draft.bookingId !== null && step === 'customer' ? (
              <View style={styles.check}>
                <Banner
                  variant="info"
                  message={tn('repair.booking.fromBooking')}
                  actionLabel={tn('repair.booking.notThis')}
                  onAction={dropBooking}
                  testID={`${testID}.booking`}
                />
              </View>
            ) : null}
            {draft.claimOf !== null && (step === 'customer' || step === 'review') ? (
              // Said where the intake starts and again before it opens, not on every step.
              <View style={styles.check}>
                <Fact
                  label={tn('repair.warrantyClaim.of')}
                  value={draft.claimOf.ticketNumber}
                  testID={`${testID}.claim`}
                />
                {claimWarrantyEnded(draft.claimOf, now()) ? (
                  <Text style={repairStyles.warning} testID={`${testID}.claim.ended`}>
                    {tn('repair.warrantyClaim.ended')}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {settings.status === 'loading' ? null : renderStep()}
          </View>
        </StepTransition>
        {showProblems &&
        (step === 'condition' || step === 'photos' || step === 'price' || step === 'review') ? (
          <View style={repairStyles.gap}>
            {/* A line's own problem shows on its field, so only step-wide ones are listed here. A
              grade still missing is named here as well: the checks below it can push the type
              out of sight of the button. The complaint is the step's first field. */}
            <RefusedField problems={step === 'condition' ? [] : listedProblems}>
              {listedProblems.map((problem) => (
                <Text key={problem} style={styles.problem} testID={`${testID}.problem.${problem}`}>
                  {tn(INTAKE_PROBLEM_KEY[problem])}
                </Text>
              ))}
            </RefusedField>
          </View>
        ) : null}
      </FlowScreen>
    </RefusedStepProvider>
  );

  function renderStep(): React.JSX.Element {
    switch (step) {
      case 'customer':
        return (
          <CustomerStep
            draft={draft}
            update={update}
            options={options}
            nameError={problemText('customerName')}
            phoneError={problemText('customerPhone')}
            other={{ error: problemText('otherPhone') }}
            messages={{
              sends: sendsMessages,
              error: problemText('messagesAgreed'),
            }}
            same={same}
            onNotSame={() => {
              same.answerNew();
              next();
            }}
            bookings={bookings}
            testID={`${testID}.customer`}
          />
        );
      case 'device':
        return (
          <DeviceStep
            draft={draft}
            update={update}
            options={options}
            brandError={problemText('deviceBrand')}
            modelError={problemText('deviceModel')}
            imeiError={problemText('deviceImei')}
            lockError={problemText('screenLock')}
            knownPhone={knownPhone}
            onOpenTicket={onOpenTicket}
            testID={`${testID}.device`}
          />
        );
      case 'condition':
        return (
          <ConditionStep
            draft={draft}
            update={update}
            options={options}
            complaintError={problemText('complaint')}
            gradeError={problemText('grade')}
            hints={hints}
            testID={`${testID}.condition`}
          />
        );
      case 'photos':
        return (
          <PhotosStep
            draft={draft}
            angles={options.photoAngles}
            progress={taking.progress}
            onTake={(angle) => taking.take([angle])}
            needsVideo={needsVideo}
            onRecordVideo={recordVideo}
            onPlayVideo={playVideo}
            testID={`${testID}.photos`}
          />
        );
      case 'price':
        return (
          <PriceStep
            draft={draft}
            update={update}
            options={options}
            listed={quote.listed}
            onPickPart={picksPart ? () => setPickingPart(true) : undefined}
            ready={ready}
            lastPaid={lastPaid}
            now={now()}
            lineError={problemText('incompleteLine')}
            emptyError={
              problemText('quoteLines') === undefined ? undefined : tn('repair.problem.emptyLine')
            }
            partError={problemText('installPart')}
            feeError={problemText('installFee')}
            priceError={problemText('installPartPrice')}
            accounts={accounts}
            deposit={deposit}
            methodError={problemText('downPaymentMethod')}
            referenceError={problemText('downPaymentReference')}
            // Wrong as soon as it is typed, not merely unfinished, so it shows straight away.
            downPaymentError={intakeDownPaymentError(problems, deposit)}
            testID={`${testID}.price`}
          />
        );
      case 'review':
        return (
          <ReviewStep
            draft={draft}
            options={options}
            ready={ready.label}
            onEdit={goTo}
            photoStrip={photos.strip}
            testID={`${testID}.review`}
          />
        );
    }
  }
}

const styles = StyleSheet.create({
  body: { marginTop: space.lg },
  problem: { ...type.bodySm, color: color.danger, marginBottom: space.xs },
  check: { marginBottom: space.md },
  customer: { ...type.body, fontWeight: '600', color: color.text, marginBottom: space.md },
});
