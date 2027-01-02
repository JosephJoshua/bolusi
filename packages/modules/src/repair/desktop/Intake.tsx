// The counter's intake on one page: customer, device, condition, photos and price as sections the
// keyboard can Tab straight through, with a summary beside them that says what is still missing and
// holds the one action that opens the ticket (Ctrl+Enter). The draft is the phone's (flows.ts): the
// same checks, the same `openTicket` input, kept across an idle lock and released only on save or
// discard.
import { CustomerNoteLine } from './CustomerNote.js';
import type { PaymentDeposit } from '../../money/payment-entry.js';
import { useIntakeDeposit, useIntakeDraft, useOpenTicket } from '../intake-draft.js';
import { useIntakeHints, type IntakeHintsView } from '../intake-hints-view.js';
import {
  useDropBooking,
  useKnownBookings,
  useOfferedCustomers,
  useKnownPhone,
  useSameCustomerAsk,
  type KnownBooking,
  type KnownPhone,
  type SameCustomerAsk,
} from '../intake-known.js';
import { useIntakeLastPaid, type LastPaidFact } from '../last-paid.js';
import { useListedQuote } from '../intake-prices.js';
import type { ListedLine } from '../listed-quote.js';
import { formatMoney, formatPhone, holdLastWord, t } from '@bolusi/i18n';
import {
  Button,
  Banner,
  CaptureTile,
  ConfirmDialog,
  Fact,
  IconButton,
  Kbd,
  PageHeader,
  PatternPad,
  SecretField,
  Skeleton,
  Segmented,
  Switch,
  TextArea,
  TextField,
  ChipGrid,
  Dialog,
  Tooltip,
  controlClass,
  useSelectOnFocus,
  OverflowText,
} from '@bolusi/ui-web';
import { CalendarClock, Camera, Check, Plus, Trash2, UserRound, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useActionRunner, useCapture, type VideoMediaRef } from '../../screen-kit/index.js';
import { PATTERN_MIN_DOTS, SCREEN_LOCK_KINDS } from '../screen-lock.js';
import type { DeviceModelRow } from '../device-models.js';
import { modelCaption, useModelPicker, type ModelPicker } from '../model-picker.js';
import { CHECKLIST_STATES, type ChecklistState } from '../constants.js';
import { useAlikeFacts } from '../alike-customers.js';
import { imeiInput } from '../contact.js';
import {
  capturedThumbnailRef,
  intakeDirty,
  intakeNeedsVideo,
  intakeTotal,
  listedAsDiscount,
  withoutLine,
  phoneText,
  priceKinds,
  restOfChecksOk,
  toggled,
  toldPriceLeft,
  asksMessages,
  stepProblems,
  claimWarrantyEnded,
  gradeQuestions,
  acceptsRupiahText,
  asksDownPayment,
  intakeBalance,
  intakeDownPayment,
  parseRupiah,
  type IntakeDraft,
  INTAKE_PROBLEM_KEY,
  type IntakeProblem,
  type IntakeStep,
  type PriceKind,
  type QuoteLineDraft,
} from '../flows.js';
import {
  DEFAULT_INTAKE_OPTIONS,
  storeIntakeOptions,
  type IntakeOption,
  type IntakeOptionLists,
} from '../intake-options.js';
import { REPAIR_PERMISSION } from '../constants.js';
import { NO_RISKS } from '../agreed-risks.js';
import { AgreedRisksFields } from './AgreedRisks.js';
import { tn } from '../i18n.js';
import {
  CHECK_STATE_KEY,
  INTAKE_STEP_KEY,
  LOCK_KIND_KEY,
  PRICE_KIND_KEY,
  optionLabel,
  technicianFacts,
  intakeDownPaymentError,
} from '../labels.js';
import { useIntakeQueue } from '../intake-queue.js';
import { whatsAppNumber } from '../../shared/whatsapp.js';
import {
  useIntakeOptionSettings,
  useSendsMessages,
  usePaymentAccounts,
  useRepairRuntime,
} from '../runtime.js';
import { useSmallPriceCheck } from '../small-price-check.js';
import type { PaymentAccountRow } from '../../money/queries.js';
import { PaymentMethodField } from '../../money/desktop/PaymentMethodField.js';
import type { MediaRef } from '@bolusi/schemas';
import { useOwnershipVideo } from '../ownership-video.js';
import { OwnershipVideoField } from './video.js';
import { GradePicker } from './GradePicker.js';
import { LastPaidNote } from './LastPaidNote.js';

import { ActionError, focusSoon } from '../../screen-kit/desktop/index.js';
import { useReadyChoices, type ReadyChoices } from '../ready-choices.js';
import { intakeTitle } from '../store-jobs-view.js';
import { ModelPhoto, MoneyField, photoLabels, rupiahText, usePhotoState } from './parts.js';
import { installsPart, isFeeLine, withPart, withRepairTypeToggled } from '../install-job.js';
import { askedPriceNote, lineKinds } from '../intake-prices.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { InventoryRuntimeProvider } from '../../inventory/runtime.js';
import { AwaitedPartSearch } from './steps.js';

/** The sections in page order; the phone's review step is the summary column here. */
const SECTIONS = [
  'customer',
  'device',
  'condition',
  'photos',
  'price',
] as const satisfies readonly IntakeStep[];
type Section = (typeof SECTIONS)[number];

/** Where the cursor goes for each problem, so "what is missing" is one keystroke from fixed. */
const PROBLEM_FIELD: Readonly<Record<IntakeProblem, string>> = {
  customerName: 'repair.desk.intake.name',
  customerPhone: 'repair.desk.intake.phone',
  otherPhone: 'repair.desk.intake.otherPhone',
  messagesAgreed: 'repair.desk.intake.messages',
  deviceBrand: 'repair.desk.intake.brand',
  deviceModel: 'repair.desk.intake.model',
  deviceImei: 'repair.desk.intake.imei',
  complaint: 'repair.desk.intake.complaint',
  grade: 'repair.desk.intake.grade',
  installMixed: 'repair.desk.intake.repairTypes',
  photos: 'repair.desk.intake.photos',
  ownershipVideo: 'repair.desk.intake.video',
  quoteLines: 'repair.desk.intake.line.0.description',
  incompleteLine: 'repair.desk.intake.lines',
  negativeTotal: 'repair.desk.intake.lines',
  belowList: 'repair.desk.intake.lines',
  installPart: 'repair.desk.intake.pickPart',
  installFee: 'repair.desk.intake.lines',
  installPartPrice: 'repair.desk.intake.lines',
  downPaymentAboveTotal: 'repair.desk.intake.downPayment',
  downPaymentMethod: 'repair.desk.intake.downPaymentMethod.methods',
  downPaymentDeposit: 'repair.desk.intake.downPayment',
  downPaymentReference: 'repair.desk.intake.downPaymentMethod.reference',
  screenLock: 'repair.desk.intake.lock.kind',
};

const CHECK_TONE: Readonly<Record<ChecklistState, 'success' | 'danger' | 'neutral'>> = {
  ok: 'success',
  issue: 'danger',
  not_checked: 'neutral',
};

export interface IntakePageProps {
  /** Read when the ticket is opened, so a page left open for hours still dates it correctly. */
  readonly now: () => number;
  readonly restoredDraft?: IntakeDraft | null | undefined;
  /**
   * `restoredDraft` was filled in from a servisan (a new warranty claim) or a booking, not typed by
   * the person: it is kept, and leaving asks, only once they change something.
   */
  readonly prefilled?: boolean | undefined;
  /** The colleague who started this intake, when it was not the person carrying on with it. */
  readonly startedBy?: string | null | undefined;
  readonly onDraftChange?: ((draft: IntakeDraft | null) => void) | undefined;
  readonly onOpened: (ticketId: string) => void;
  /** Leaves the intake, kept as it is, for a servisan it names (the phone is in the store already). */
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
  readonly onCancel: () => void;
}

/** Saves the intake from anywhere on the page; the same keys on every keyboard layout. */
const SAVE_KEYS = 'Ctrl+Enter';

export function IntakePage({
  now,
  restoredDraft,
  prefilled = false,
  startedBy = null,
  onDraftChange,
  onOpened,
  onOpenTicket,
  onCancel,
}: IntakePageProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  // "Simpan servisan" does not spin under the camera or the video player.
  const media = useCapture(runner);
  const { draft, setDraft, photosExpired, videoExpired } = useIntakeDraft(
    restoredDraft,
    (ticketId) => {
      onDraftChange?.(null);
      onOpened(ticketId);
    },
  );
  const [startedAs] = useState(draft);
  const [showProblems, setShowProblems] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);

  // The store's lists, live; if they cannot be read the built-in ones stand in, and the command
  // still checks the photos against the store's current list.
  const settings = useIntakeOptionSettings();
  const options = useMemo(
    () =>
      settings.status === 'ready' ? storeIntakeOptions(settings.data) : DEFAULT_INTAKE_OPTIONS,
    [settings],
  );
  const update = (patch: Partial<IntakeDraft>): void =>
    setDraft((current) => ({ ...current, ...patch }));
  // A claim filled in from its servisan is not yet anything the person typed.
  const { inventory } = runtime;
  const picksPart = inventory?.hasPermission(INVENTORY_PERMISSION.read) === true;
  const [pickingPart, setPickingPart] = useState(false);
  const dirty = intakeDirty(draft) && (!prefilled || draft !== startedAs);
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
  const problemsBy = useMemo(
    () =>
      Object.fromEntries(
        SECTIONS.map((section) => [
          section,
          stepProblems(draft, section, options, accounts, quote.floor, deposit, sendsMessages),
        ]),
      ),
    [draft, options, accounts, quote.floor, deposit, sendsMessages],
  ) as Readonly<Record<Section, IntakeProblem[]>>;
  const problems = SECTIONS.flatMap((section) => problemsBy[section]);
  const problemText = (problem: IntakeProblem): string | undefined =>
    showProblems && problems.includes(problem) ? tn(INTAKE_PROBLEM_KEY[problem]) : undefined;

  // Write-through retention: every change, never on unmount (an unmount is what a lock looks like).
  useEffect(() => {
    onDraftChange?.(dirty ? draft : null);
  }, [dirty, draft, onDraftChange]);

  // "Pelanggan yang sama?" held the save back: the keyboard goes to the customers it asks about.
  const firstSame = same.rows?.[0]?.id;
  useEffect(() => {
    if (same.token !== null && firstSame !== undefined) {
      focusSoon(`repair.desk.intake.match.${firstSame}`);
    }
  }, [same.token, firstSame]);

  // Started for a customer already known (their next phone), it goes straight to the phone.
  const asksDevice =
    startedAs.customer.kind === 'existing' && startedAs.device.model === '' && prefilled;
  useEffect(() => {
    if (asksDevice) focusSoon('repair.desk.intake.model');
  }, [asksDevice]);

  const requestLeave = (): void => {
    if (!dirty) {
      onDraftChange?.(null);
      onCancel();
    } else setLeaving(true);
  };

  const focusProblem = (problem: IntakeProblem): void => {
    const target = pageRef.current?.querySelector<HTMLElement>(
      `[data-testid="${PROBLEM_FIELD[problem]}"]`,
    );
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // A section (the photos, the price lines) hands focus to its first control.
    const control =
      target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
        ? target
        : target?.querySelector<HTMLElement>('input, textarea, button');
    control?.focus({ preventScroll: true });
  };

  const openTicket = useOpenTicket(runner, now, (ticketId) => {
    onDraftChange?.(null);
    onOpened(ticketId);
  });
  const smallPrice = useSmallPriceCheck(draft.lines.map((line) => line.amount));
  const save = (): void => {
    if (settings.status === 'loading' || loadedAccounts === null) return;
    if (problems.length > 0) {
      setShowProblems(true);
      focusProblem(problems[0]!);
      return;
    }
    // "150" for 150 ribu is asked about once, beside the button.
    if (!smallPrice.passes()) return;
    same.before(() => openTicket(draft, options, accounts, deposit));
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // Not under a dialog (the discard question): its own buttons answer it.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]') !== null) return;
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const takePhoto = (angle: IntakeOption): void => {
    void media
      .capture(() => runtime.capturePhoto({ title: optionLabel('photoAngles', angle) }))
      .then((captured) => {
        if (captured === undefined || captured === null) return;
        setDraft((current) => ({
          ...current,
          photos: { ...current.photos, [angle.id]: captured.mediaRef },
        }));
      });
  };

  const video = useOwnershipVideo();
  const needsVideo = intakeNeedsVideo(draft, options);
  const recordVideo =
    video.record === undefined
      ? undefined
      : (): void => {
          const record = video.record!;
          void media.capture(record).then((captured) => {
            if (captured === undefined || captured === null) return;
            setDraft((current) => ({ ...current, ownershipVideo: captured.videoRef }));
          });
        };
  const playVideo =
    video.play === undefined
      ? undefined
      : (ref: VideoMediaRef): void => void media.capture(() => video.play!(ref));

  /** Every angle still missing, one after another; backing out of one stops there. */
  const takeMissing = (): void => {
    const missing = options.photoAngles.filter((angle) => draft.photos[angle.id] === undefined);
    void media.capture(async () => {
      for (const angle of missing) {
        const captured = await runtime.capturePhoto({ title: optionLabel('photoAngles', angle) });
        if (captured === null) return;
        setDraft((current) => ({
          ...current,
          photos: { ...current.photos, [angle.id]: captured.mediaRef },
        }));
      }
    });
  };

  return (
    <div ref={pageRef} className="flex min-h-0 flex-1 flex-col" data-testid="repair.desk.intake">
      <PageHeader
        title={intakeTitle(draft)}
        onBack={requestLeave}
        backLabel={t('core.action.back')}
        trail={[{ key: 'repair', label: tn('repair.board.title'), onSelect: requestLeave }]}
        trailLabel={t('core.nav.trail')}
        actions={
          dirty ? (
            <Button
              label={tn('repair.intake.discard')}
              variant="dangerText"
              onClick={() => setLeaving(true)}
              data-testid="repair.desk.intake.discard"
            />
          ) : undefined
        }
      >
        {startedBy === null ? null : (
          <OverflowText
            text={tn('repair.intake.startedBy', { name: startedBy })}
            className="text-body text-text-muted"
            testId="repair.desk.intake.startedBy"
          />
        )}
      </PageHeader>
      {settings.status === 'loading' ? (
        // The store's lists decide the checks and photo angles: wait for them rather than let the
        // form change under the person typing.
        <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-6 pt-2" aria-busy>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        // Laid out by the room the page has, not the screen: the sidebar may be open or not. The
        // summary narrows, then drops under the form; field pairs stack when a column is narrow.
        <div className="@container min-h-0 flex-1 scroll-pane-6">
          <div className="mx-auto grid max-w-[1180px] grid-cols-1 gap-8 pb-12 pt-2 @3xl:grid-cols-[minmax(0,1fr)_248px] @5xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="@container flex min-w-0 flex-col gap-6">
              {draft.bookingId === null ? null : (
                <div data-testid="repair.desk.intake.booking">
                  <Banner
                    tone="info"
                    message={tn('repair.booking.fromBooking')}
                    action={
                      <Button
                        label={tn('repair.booking.notThis')}
                        size="sm"
                        onClick={dropBooking}
                        data-testid="repair.desk.intake.booking.drop"
                      />
                    }
                  />
                </div>
              )}
              {draft.claimOf === null ? null : (
                <div className="flex flex-col gap-2" data-testid="repair.desk.intake.claim">
                  <Banner
                    tone="info"
                    message={tn('repair.warrantyClaim.intakeNote', {
                      number: draft.claimOf.ticketNumber,
                    })}
                  />
                  {claimWarrantyEnded(draft.claimOf, now()) ? (
                    <Banner tone="warning" message={tn('repair.warrantyClaim.ended')} />
                  ) : null}
                </div>
              )}
              <IntakeSection
                n={1}
                section="customer"
                complete={problemsBy.customer.length === 0 && customerGiven(draft)}
              >
                <CustomerFields
                  draft={draft}
                  update={update}
                  nameError={problemText('customerName')}
                  phoneError={problemText('customerPhone')}
                  other={{ error: problemText('otherPhone') }}
                  messages={{ sends: sendsMessages, error: problemText('messagesAgreed') }}
                  same={same}
                  onNotSame={() => {
                    same.answerNew();
                    saveRef.current();
                  }}
                  bookings={bookings}
                />
              </IntakeSection>
              <IntakeSection n={2} section="device" complete={problemsBy.device.length === 0}>
                <DeviceFields
                  draft={draft}
                  update={update}
                  options={options}
                  brandError={problemText('deviceBrand')}
                  modelError={problemText('deviceModel')}
                  imeiError={problemText('deviceImei')}
                  lockError={problemText('screenLock')}
                  knownPhone={knownPhone}
                  onOpenTicket={onOpenTicket}
                />
              </IntakeSection>
              <IntakeSection n={3} section="condition" complete={problemsBy.condition.length === 0}>
                <ConditionFields
                  draft={draft}
                  update={update}
                  options={options}
                  complaintError={problemText('complaint')}
                  gradeError={problemText('grade')}
                  hints={hints}
                />
              </IntakeSection>
              <IntakeSection n={4} section="photos" complete={problemsBy.photos.length === 0}>
                {photosExpired ? (
                  <p role="status" className="mb-3 text-small font-semibold text-warning">
                    {tn('repair.photo.expired')}
                  </p>
                ) : null}
                <PhotoFields
                  draft={draft}
                  angles={options.photoAngles}
                  onTake={takePhoto}
                  onTakeMissing={takeMissing}
                  showMissing={showProblems}
                />
                {needsVideo ? (
                  <div
                    className="mt-6 flex flex-col gap-3 focus:outline-none"
                    tabIndex={-1}
                    data-testid="repair.desk.intake.video"
                  >
                    <div>
                      <p className="text-body font-semibold text-text">
                        {tn('repair.video.title')}
                      </p>
                      <p className="text-body text-text-muted">{tn('repair.video.hint')}</p>
                    </div>
                    {videoExpired && draft.ownershipVideo === null ? (
                      <p role="status" className="text-small font-semibold text-warning">
                        {tn('repair.video.expired')}
                      </p>
                    ) : null}
                    <OwnershipVideoField
                      video={draft.ownershipVideo}
                      recordedAt={null}
                      onRecord={recordVideo}
                      onPlay={playVideo}
                      noCamera={recordVideo === undefined}
                      invalid={showProblems}
                      testId="repair.desk.intake.video.clip"
                    />
                    {problemText('ownershipVideo') === undefined ? null : (
                      <p role="alert" className="text-small text-danger">
                        {problemText('ownershipVideo')}
                      </p>
                    )}
                  </div>
                ) : null}
              </IntakeSection>
              <IntakeSection n={5} section="price" complete={problemsBy.price.length === 0}>
                <PriceFields
                  draft={draft}
                  update={update}
                  options={options}
                  now={now()}
                  kinds={priceKinds(runtime.hasPermission(REPAIR_PERMISSION.discount))}
                  lineError={problemText('incompleteLine')}
                  totalError={
                    problemText('negativeTotal') ??
                    (installsPart(draft) && problemText('belowList') !== undefined
                      ? tn(
                          runtime.hasPermission(REPAIR_PERMISSION.discount)
                            ? 'repair.hint.belowList'
                            : 'repair.hint.belowListRestore',
                        )
                      : problemText('belowList')) ??
                    problemText('installPart') ??
                    problemText('installFee') ??
                    problemText('installPartPrice')
                  }
                  emptyError={
                    problemText('quoteLines') === undefined
                      ? undefined
                      : tn('repair.problem.emptyLine')
                  }
                  listed={quote.listed}
                  onPickPart={picksPart ? () => setPickingPart(true) : undefined}
                  ready={ready}
                  lastPaid={lastPaid}
                  // Wrong as soon as it is typed, not merely unfinished, so it shows straight away.
                  downPaymentError={intakeDownPaymentError(problems, deposit)}
                  deposit={deposit}
                  accounts={accounts}
                  methodError={problemText('downPaymentMethod')}
                  referenceError={problemText('downPaymentReference')}
                />
              </IntakeSection>
            </div>
            <Summary
              draft={draft}
              options={options}
              ready={ready.label}
              problemsBy={problemsBy}
              showProblems={showProblems}
              onJump={focusProblem}
              onSave={save}
              busy={media.busy}
              asks={smallPrice.message}
              error={<ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />}
            />
          </div>
        </div>
      )}
      {pickingPart && inventory !== undefined ? (
        <InventoryRuntimeProvider runtime={inventory}>
          <Dialog
            open
            onRequestClose={() => setPickingPart(false)}
            title={tn('repair.work.pickPart')}
            closeLabel={t('core.action.close')}
            testId="repair.desk.intake.pickPart.dialog"
          >
            <AwaitedPartSearch
              device={draft.device}
              pickedId={null}
              sellTo={draft.customer.kind === 'existing' ? draft.customer.customerId : null}
              onPick={(part) => {
                update({ lines: withPart(draft.lines, part, tn('repair.price.installFee')) });
                setPickingPart(false);
              }}
              testId="repair.desk.intake.pickPart.search"
            />
          </Dialog>
        </InventoryRuntimeProvider>
      ) : null}
      <ConfirmDialog
        open={leaving}
        title={tn('repair.intake.discardTitle')}
        message={tn('repair.intake.discardMessage')}
        confirmLabel={tn('repair.intake.discard')}
        cancelLabel={tn('repair.intake.keepEditing')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setLeaving(false);
          onDraftChange?.(null);
          onCancel();
        }}
        onCancel={() => setLeaving(false)}
        testId="repair.desk.intake.discardConfirm"
      />
    </div>
  );
}

function customerGiven(draft: IntakeDraft): boolean {
  return draft.customer.kind === 'existing' || draft.customer.name.trim() !== '';
}

function IntakeSection({
  n,
  section,
  complete,
  action,
  children,
}: {
  readonly n: number;
  readonly section: Section;
  readonly complete: boolean;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <section
      id={`intake-${section}`}
      aria-labelledby={`intake-${section}-title`}
      data-testid={`repair.desk.intake.section.${section}`}
      className="rounded-md border border-border bg-surface p-6"
    >
      <div className="mb-4 flex items-center gap-3">
        <span
          aria-hidden
          className={
            complete
              ? 'flex size-7 shrink-0 items-center justify-center rounded-full bg-success text-white'
              : 'tabular flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-alt text-small font-bold text-text-muted'
          }
        >
          {complete ? <Check size={16} /> : n}
        </span>
        <h2 id={`intake-${section}-title`} className="flex-1 text-heading font-semibold text-text">
          {tn(INTAKE_STEP_KEY[section])}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

// ── customer ────────────────────────────────────────────────────────────────────────────────

/**
 * A new customer by name and phone, with existing customers whose name or phone fuzzily match
 * offered as the counter types, so a returning customer is picked instead of entered twice.
 */
export function CustomerFields({
  draft,
  update,
  nameError,
  phoneError,
  other,
  currentCustomerId,
  messages,
  same,
  onNotSame,
  bookings = [],
}: {
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  readonly nameError: string | undefined;
  readonly phoneError: string | undefined;
  /** Offers a second number, as an intake and its correction do; absent on a booking. */
  readonly other?: { readonly error: string | undefined } | undefined;
  /** The customer a correction starts from, never offered as a match for itself. */
  readonly currentCustomerId?: string | undefined;
  /** Asking about automatic WhatsApp messages; absent where it is not asked (a correction). */
  readonly messages?: { readonly sends: boolean; readonly error: string | undefined } | undefined;
  /** "Pelanggan yang sama?", where a new customer would be registered (an intake). */
  readonly same?: SameCustomerAsk | undefined;
  /** "Bukan, pelanggan baru": goes on with what the question held back. */
  readonly onNotSame?: (() => void) | undefined;
  /** Their bookings still open, to take the phone in from. */
  readonly bookings?: readonly KnownBooking[] | undefined;
}): React.JSX.Element {
  const customer = draft.customer;
  // A name already registered is asked about in the list's place.
  const asked = same?.rows ?? null;
  const found = useOfferedCustomers(draft, currentCustomerId);
  const offered = asked ?? found;
  const alike = useAlikeFacts(offered);
  // The customers found work like a suggestion list: ↓ from the name or phone moves into them,
  // ↑/↓ move between them, Escape goes back to the phone. ↓ past them reaches the second number.
  const addsOther = other !== undefined && draft.otherPhone === null;
  const intoMatches = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    const [first] = offered;
    if (event.key !== 'ArrowDown' || (first === undefined && !addsOther)) return;
    event.preventDefault();
    focusSoon(
      first === undefined ? 'repair.desk.intake.addOther' : `repair.desk.intake.match.${first.id}`,
    );
  };
  const withinMatches = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button')];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = at + (event.key === 'ArrowDown' ? 1 : -1);
      if (next < 0) focusSoon('repair.desk.intake.phone');
      else if (next === buttons.length && addsOther) focusSoon('repair.desk.intake.addOther');
      else buttons[Math.min(next, buttons.length - 1)]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      focusSoon('repair.desk.intake.phone');
    }
  };

  const question =
    messages !== undefined && asksMessages(draft, messages.sends) ? (
      <MessagesQuestion
        agreed={draft.messagesAgreed}
        onAnswer={(messagesAgreed) => update({ messagesAgreed })}
        error={messages.error}
      />
    ) : null;

  const booked = bookings.map((booking) => (
    <div key={booking.id} data-testid={`repair.desk.intake.known.${booking.id}`}>
      <Banner
        tone="info"
        icon={CalendarClock}
        message={booking.message}
        action={
          <Button
            label={tn('repair.booking.useData')}
            size="sm"
            onClick={booking.use}
            data-testid={`repair.desk.intake.known.${booking.id}.use`}
          />
        }
      />
    </div>
  ));

  // Their phone stays in the store, so another number may be the only way to reach them.
  const otherPhone =
    other === undefined ? null : draft.otherPhone === null ? (
      <Button
        label={tn('repair.customer.addOther')}
        icon={Plus}
        variant="text"
        size="sm"
        edge="start"
        className="self-start"
        // Rarely needed, so typing a new customer goes on past it with Tab; ↓ from the phone reaches it.
        tabIndex={customer.kind === 'new' ? -1 : undefined}
        onClick={() => update({ otherPhone: '' })}
        data-testid="repair.desk.intake.addOther"
      />
    ) : (
      <TextField
        label={tn('repair.customer.otherPhone')}
        placeholder={tn('repair.customer.phoneHint')}
        value={draft.otherPhone}
        onChange={(event) => update({ otherPhone: phoneText(event.target.value) })}
        inputMode="tel"
        autoComplete="off"
        error={other.error}
        autoFocus={draft.otherPhone === ''}
        data-testid="repair.desk.intake.otherPhone"
      />
    );

  if (customer.kind === 'existing') {
    return (
      <div className="flex flex-col gap-4">
        <div
          className="flex items-center gap-4 rounded-sm bg-surface-alt px-4 py-3"
          data-testid="repair.desk.intake.picked"
        >
          <UserRound size={20} className="text-text-muted" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-body font-semibold text-text">{customer.name}</p>
            {customer.phone === null ? null : (
              <p className="tabular text-small text-text-muted">{formatPhone(customer.phone)}</p>
            )}
            <CustomerNoteLine
              customerId={customer.customerId}
              testId="repair.desk.intake.customerNote"
            />
          </div>
          {/* A claim is for the customer whose servisan it is. */}
          {draft.claimOf !== null ? null : (
            <Button
              label={tn('repair.customer.change')}
              size="sm"
              icon={X}
              onClick={() => {
                update({
                  customer: { kind: 'new', name: '', phone: '' },
                  otherPhone: null,
                  messagesAgreed: null,
                });
                focusSoon('repair.desk.intake.name');
              }}
              data-testid="repair.desk.intake.changeCustomer"
            />
          )}
        </div>
        {otherPhone}
        {booked}
        {question}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
        <TextField
          label={tn('repair.customer.name')}
          value={customer.name}
          onChange={(event) => update({ customer: { ...customer, name: event.target.value } })}
          error={nameError}
          autoFocus
          autoComplete="off"
          onKeyDown={intoMatches}
          data-testid="repair.desk.intake.name"
        />
        <TextField
          label={tn('repair.customer.phoneOptional')}
          placeholder={tn('repair.customer.phoneHint')}
          value={customer.phone}
          onChange={(event) =>
            update({ customer: { ...customer, phone: phoneText(event.target.value) } })
          }
          inputMode="tel"
          autoComplete="off"
          error={phoneError}
          onKeyDown={intoMatches}
          data-testid="repair.desk.intake.phone"
        />
        {otherPhone === null ? null : (
          <div className="flex flex-col @lg:col-start-2">{otherPhone}</div>
        )}
      </div>
      {offered.length > 0 ? (
        <div data-testid="repair.desk.intake.matches" onKeyDown={withinMatches}>
          {asked === null ? (
            <p className="mb-1 flex items-center gap-2 text-small font-semibold text-text-muted">
              {tn('repair.customer.existing')}
              <Kbd>↓</Kbd>
            </p>
          ) : (
            <div role="alert" className="mb-2" data-testid="repair.desk.intake.same">
              <p className="text-body font-semibold text-text">{tn('repair.customer.sameTitle')}</p>
              <p className="text-small text-warning">{tn('repair.customer.sameHint')}</p>
            </div>
          )}
          <ul className="divide-y divide-border rounded-sm border border-border">
            {offered.map((row) => (
              <li key={row.id} className="flex items-center gap-4 px-4 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-body font-semibold text-text">{row.name}</p>
                  {row.phone === null ? null : (
                    <p className="tabular text-small text-text-muted">{formatPhone(row.phone)}</p>
                  )}
                  {alike.has(row.id) ? (
                    <p
                      className="whitespace-pre-line text-small text-text-muted"
                      data-testid={`repair.desk.intake.match.${row.id}.facts`}
                    >
                      {alike.get(row.id)}
                    </p>
                  ) : null}
                </div>
                <Button
                  label={tn('repair.desk.useCustomer')}
                  aria-label={`${tn('repair.desk.useCustomer')}: ${row.name}`}
                  size="sm"
                  // Out of the Tab order: Tab from the phone goes on to the phone's details, so
                  // typing on never picks someone by accident. ↓ from either field reaches them.
                  tabIndex={-1}
                  onClick={() => {
                    update({
                      customer: {
                        kind: 'existing',
                        customerId: row.id,
                        name: row.name,
                        phone: row.phone,
                      },
                      // Typed for someone else, or for them: asked again of whoever it now is.
                      messagesAgreed: null,
                    });
                    focusSoon(
                      messages?.sends === true && whatsAppNumber(row.phone) !== null
                        ? MESSAGES_FIELD
                        : 'repair.desk.intake.model',
                    );
                  }}
                  data-testid={`repair.desk.intake.match.${row.id}`}
                />
              </li>
            ))}
          </ul>
          {asked === null ? null : (
            <div className="mt-3">
              <Button
                label={tn('repair.customer.notSame')}
                size="sm"
                onClick={onNotSame}
                data-testid="repair.desk.intake.notSame"
              />
            </div>
          )}
        </div>
      ) : null}
      {booked}
      {question}
    </div>
  );
}

const MESSAGES_FIELD = 'repair.desk.intake.messages';

/** "Boleh kami kabari lewat WhatsApp?": the customer's Ya or Tidak, neither picked until asked. */
function MessagesQuestion({
  agreed,
  onAnswer,
  error,
}: {
  readonly agreed: boolean | null;
  readonly onAnswer: (agreed: boolean) => void;
  readonly error: string | undefined;
}): React.JSX.Element {
  return (
    <div>
      <p className="mb-1 question">{tn('repair.messages.question')}</p>
      <Segmented
        label={tn('repair.messages.question')}
        options={[
          { value: 'yes', label: tn('repair.messages.yes') },
          { value: 'no', label: tn('repair.messages.no') },
        ]}
        value={agreed === null ? null : agreed ? 'yes' : 'no'}
        onChange={(answer) => onAnswer(answer === 'yes')}
        fill
        testId={MESSAGES_FIELD}
      />
      {error === undefined ? (
        <p className="mt-1 text-small text-text-muted">{tn('repair.messages.questionHint')}</p>
      ) : (
        <p className="mt-1 text-small text-danger" data-testid={`${MESSAGES_FIELD}.error`}>
          {error}
        </p>
      )}
    </div>
  );
}

// ── device ──────────────────────────────────────────────────────────────────────────────────

export function DeviceFields({
  draft,
  update,
  options,
  brandError,
  modelError,
  imeiError,
  lockError,
  brief = false,
  knownPhone = null,
  onOpenTicket,
}: {
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  readonly options: IntakeOptionLists;
  readonly brandError: string | undefined;
  readonly modelError: string | undefined;
  readonly imeiError?: string | undefined;
  readonly lockError?: string | undefined;
  /** A booking: which phone it is, without what only the phone in hand can tell. */
  readonly brief?: boolean | undefined;
  /** The phone is in the store already or was before, under a servisan opened from here. */
  readonly knownPhone?: KnownPhone | null | undefined;
  readonly onOpenTicket?: ((ticketId: string) => void) | undefined;
}): React.JSX.Element {
  const device = draft.device;
  const set = (patch: Partial<IntakeDraft['device']>): void =>
    update({ device: { ...device, ...patch } });
  const picker = useModelPicker(device, set);
  const { matched, colours, memory } = picker;
  const claim = draft.claimOf !== null;
  const fixedImei = draft.claimOf?.imei ?? '';
  return (
    <div className="flex flex-col gap-4">
      {/* A claim is for the phone its servisan repaired: shown, never retyped. */}
      {!claim ? (
        <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
          <ModelField
            value={device.model}
            onChange={(model) => set({ model })}
            picker={picker}
            error={modelError}
          />
          {/* The brands to pick stand under the field they fill. */}
          <div className="flex flex-col gap-2">
            <TextField
              label={tn('repair.device.brand')}
              value={device.brand}
              onChange={(event) => set({ brand: event.target.value })}
              error={brandError}
              autoComplete="off"
              data-testid="repair.desk.intake.brand"
            />
            {/* Quick picks only while the brand is still open; a catalog model already gave it. */}
            {matched !== null ? null : (
              <ChipGrid
                label={tn('repair.options.list.brands')}
                options={options.brands.map((option) => {
                  const brand = optionLabel('brands', option);
                  return { value: brand, label: brand };
                })}
                isSelected={(brand) => device.brand === brand}
                // A shortcut into the field above: tapping the picked one again empties it.
                onToggle={(brand) => set({ brand: device.brand === brand ? '' : brand })}
                skipTab
              />
            )}
          </div>
        </div>
      ) : matched === null ? (
        <p
          className="text-body font-semibold text-text"
          data-testid="repair.desk.intake.claimDevice"
        >
          {device.brand} {device.model}
        </p>
      ) : null}
      {matched === null ? null : (
        <div
          className="flex items-center gap-4 rounded-sm bg-surface-alt px-4 py-3"
          data-testid="repair.desk.intake.modelMatch"
        >
          <ModelPhoto photo={matched.photo} large />
          <div className="min-w-0">
            <p className="text-body font-semibold text-text">
              {matched.brand} {matched.model}
            </p>
            {matched.announcedYear === null ? null : (
              <p className="text-small text-text-muted">
                {tn('repair.device.released', { year: String(matched.announcedYear) })}
              </p>
            )}
            {memory.length === 0 ? null : (
              <p className="text-small text-text-muted">{memory.join(' · ')}</p>
            )}
          </div>
        </div>
      )}
      {claim ? (
        <p className="text-small text-text-muted" data-testid="repair.desk.intake.claimDevice.note">
          {tn('repair.warrantyClaim.sameDevice')}
        </p>
      ) : null}
      {brief ? null : (
        <>
          <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
            <div className="flex flex-col gap-2">
              <TextField
                label={tn('repair.device.colorField')}
                value={device.color}
                onChange={(event) => set({ color: event.target.value })}
                autoComplete="off"
                data-testid="repair.desk.intake.color"
              />
              {colours.length === 0 ? null : (
                <ChipGrid
                  label={tn('repair.device.colorField')}
                  options={colours.map((colour) => ({ value: colour, label: colour }))}
                  isSelected={(colour) => device.color === colour}
                  onToggle={(colour) => set({ color: device.color === colour ? '' : colour })}
                  skipTab
                />
              )}
            </div>
            <div className="flex flex-col gap-2">
              {/* A claim's phone keeps the IMEI its servisan wrote down: shown, never retyped. */}
              {fixedImei === '' ? (
                <TextField
                  label={tn('repair.device.imeiField')}
                  value={device.imei}
                  onChange={(event) => set({ imei: imeiInput(event.target.value) })}
                  inputMode="numeric"
                  error={imeiError}
                  autoComplete="off"
                  inputClassName="tabular"
                  data-testid="repair.desk.intake.imei"
                />
              ) : (
                <dl>
                  <Fact
                    label={tn('repair.device.imei')}
                    value={<span className="tabular">{fixedImei}</span>}
                    testId="repair.desk.intake.imei"
                  />
                </dl>
              )}
              {/* Right under the number that says so, not past the colours. */}
              {knownPhone === null ? null : (
                <div data-testid="repair.desk.intake.stillHere">
                  <Banner
                    tone={knownPhone.tone}
                    message={knownPhone.message}
                    action={
                      onOpenTicket === undefined ? undefined : (
                        <Button
                          label={tn('repair.device.openStillHere')}
                          size="sm"
                          onClick={() => onOpenTicket(knownPhone.ticketId)}
                          data-testid="repair.desk.intake.stillHere.open"
                        />
                      )
                    }
                  />
                </div>
              )}
            </div>
          </div>
          <ScreenLockFields
            kind={device.lockKind}
            value={device.passcode}
            onChange={(lockKind, passcode) =>
              update({ device: { ...draft.device, lockKind, passcode } })
            }
            error={lockError}
          />
        </>
      )}
    </div>
  );
}

/**
 * Whether a suggestion only completes what was typed ("a55" → Galaxy A55), so Enter may take it.
 * A different model the fuzzy search found ("Galaxy A54" → Galaxy A55) never does.
 */
function completesTyped(row: DeviceModelRow, typed: string): boolean {
  const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, '');
  const text = plain(typed);
  return (
    text !== '' &&
    (plain(row.model).includes(text) || plain(`${row.brand}${row.model}`).includes(text))
  );
}

/**
 * The model, typed the way the customer says it. As it is typed, models from the phone catalog and
 * from earlier intakes are offered with their picture; arrow keys and Enter pick one, Escape closes
 * the list. Nothing has to match: a model nobody has heard of is kept as typed, so Enter takes a
 * suggestion only when the arrows chose it or it completes what was typed (`completesTyped`).
 */
function ModelField({
  value,
  onChange,
  picker,
  error,
}: {
  readonly value: string;
  readonly onChange: (model: string) => void;
  readonly picker: ModelPicker;
  readonly error: string | undefined;
}): React.JSX.Element {
  // Opens once something is typed: a model already filled in (a claim, a kept draft) needs no list.
  const [open, setOpen] = useState(false);
  // -1 until the arrows choose a row; until then the first row that completes the text leads.
  const [chosen, setChosen] = useState(-1);
  const rows = open ? picker.suggestions : [];
  const active = chosen === -1 ? rows.findIndex((row) => completesTyped(row, value)) : chosen;
  const listId = 'repair.desk.intake.models';
  const choose = (row: DeviceModelRow): void => {
    picker.pick(row);
    setOpen(false);
  };
  return (
    <div className="relative self-start">
      <TextField
        label={tn('repair.device.model')}
        placeholder={tn('repair.device.modelHint')}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setChosen(-1);
        }}
        onBlur={() => {
          setOpen(false);
          picker.tidyModel();
        }}
        onKeyDown={(event) => {
          if (rows.length === 0) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setChosen(
              active === -1 && step === -1
                ? rows.length - 1
                : (active + step + rows.length) % rows.length,
            );
          } else if (event.key === 'Enter' && !event.ctrlKey) {
            event.preventDefault();
            const row = rows[active];
            if (row === undefined) {
              setOpen(false);
              picker.tidyModel();
            } else choose(row);
          } else if (event.key === 'Escape') {
            // Closes the list only, not the page around it.
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }
        }}
        role="combobox"
        aria-expanded={rows.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active === -1 ? undefined : `${listId}.${String(active)}`}
        error={error}
        autoComplete="off"
        data-testid="repair.desk.intake.model"
      />
      {rows.length === 0 ? null : (
        <ul
          id={listId}
          role="listbox"
          aria-label={tn('repair.device.model')}
          data-testid={listId}
          className="absolute inset-x-0 top-full z-20 mt-1 animate-pop-in overflow-hidden rounded-sm border border-border bg-surface p-1 shadow-lg"
        >
          {rows.map((row, index) => (
            <li
              key={row.key}
              id={`${listId}.${String(index)}`}
              data-testid={`${listId}.${String(index)}`}
              role="option"
              aria-selected={index === active}
              // Keeps the focus in the field, so picking does not count as leaving it.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(row)}
              onMouseEnter={() => setChosen(index)}
              className={`flex cursor-pointer items-center gap-3 rounded-xs px-2 py-1 ${index === active ? 'bg-surface-alt' : ''}`}
            >
              <ModelPhoto photo={row.photo} />
              <span className="min-w-0">
                <span className="block text-body font-semibold text-text">{row.model}</span>
                <span className="block text-small text-text-muted">{modelCaption(row)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * How the phone is unlocked: nothing, a PIN, a password, or the pattern, drawn with the mouse the
 * way the customer draws it (or typed as dot numbers). A typed PIN or password stays hidden, with
 * an eye button to check it with the customer. The rules are the phone's (`stepProblems`).
 */
function ScreenLockFields({
  kind,
  value,
  onChange,
  error,
}: {
  readonly kind: IntakeDraft['device']['lockKind'];
  readonly value: string;
  readonly onChange: (kind: IntakeDraft['device']['lockKind'], value: string) => void;
  /** Set when a lock kind is chosen but nothing was entered for it. */
  readonly error: string | undefined;
}): React.JSX.Element {
  const [tooShort, setTooShort] = useState(false);
  const secret = {
    showLabel: tn('repair.passcode.show'),
    hideLabel: tn('repair.passcode.hide'),
    error,
    autoFocus: true,
    autoComplete: 'off',
    className: 'max-w-80',
  };
  return (
    <div className="flex flex-col gap-3" data-testid="repair.desk.intake.lock">
      <div>
        <p className="mb-1 question">{tn('repair.device.passcode')}</p>
        <Segmented
          label={tn('repair.device.passcode')}
          options={(['none', ...SCREEN_LOCK_KINDS] as const).map((option) => ({
            value: option,
            label: tn(LOCK_KIND_KEY[option]),
          }))}
          value={kind}
          onChange={(next) => {
            setTooShort(false);
            if (next !== kind) onChange(next, '');
          }}
          testId="repair.desk.intake.lock.kind"
        />
      </div>
      {kind === 'pin' ? (
        <SecretField
          {...secret}
          label={tn('repair.lock.pinField')}
          inputMode="numeric"
          value={value}
          onChange={(event) => onChange('pin', event.target.value.replace(/\D/g, ''))}
          data-testid="repair.desk.intake.lock.pin"
        />
      ) : null}
      {kind === 'password' ? (
        <SecretField
          {...secret}
          label={tn('repair.lock.passwordField')}
          value={value}
          onChange={(event) => onChange('password', event.target.value)}
          data-testid="repair.desk.intake.lock.password"
        />
      ) : null}
      {kind === 'pattern' ? (
        <div className="flex flex-wrap items-start gap-6">
          <PatternPad
            value={value}
            onChange={(drawn) => {
              // A pattern shorter than Android allows was not finished: draw it again.
              const finished = drawn.length >= PATTERN_MIN_DOTS;
              setTooShort(!finished);
              onChange('pattern', finished ? drawn : '');
            }}
            label={tn('repair.lock.patternLabel')}
            testId="repair.desk.intake.lock.pattern"
          />
          <div className="flex flex-col items-start gap-2 pt-1">
            <p
              role={tooShort || error !== undefined ? 'alert' : undefined}
              className={`max-w-60 text-small ${tooShort || error !== undefined ? 'text-danger' : 'text-text-muted'}`}
            >
              {tooShort ? tn('repair.lock.patternShort') : (error ?? tn('repair.lock.patternHint'))}
            </p>
            {value === '' ? null : (
              <Button
                label={tn('repair.lock.patternRedo')}
                variant="text"
                size="sm"
                className="-ml-2"
                onClick={() => onChange('pattern', '')}
                data-testid="repair.desk.intake.lock.redo"
              />
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ── condition ───────────────────────────────────────────────────────────────────────────────

export function ConditionFields({
  draft,
  update,
  options,
  complaintError,
  gradeError,
  hints,
  brief = false,
}: {
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  readonly options: IntakeOptionLists;
  readonly complaintError: string | undefined;
  readonly gradeError?: string | undefined;
  readonly hints: IntakeHintsView | null;
  /** A booking: what is wrong and the repairs asked for, before anyone checks the phone. */
  readonly brief?: boolean | undefined;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-6">
      <TextArea
        label={tn('repair.condition.complaint')}
        value={draft.complaint}
        onChange={(event) => update({ complaint: event.target.value })}
        error={complaintError}
        rows={2}
        data-testid="repair.desk.intake.complaint"
      />
      {/* A suggestion from the store's own past servisan; a press picks that repair below. */}
      {hints === null ? null : (
        <div className="rounded-md bg-surface-alt p-4" data-testid="repair.desk.intake.hints">
          <p className="text-small font-semibold text-text">{hints.basis}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {hints.lines.map((line) => (
              <button
                key={line.repairType}
                type="button"
                aria-pressed={line.picked}
                onClick={() =>
                  update(
                    withRepairTypeToggled(draft, line.repairType, tn('repair.price.installFee')),
                  )
                }
                data-testid={`repair.desk.intake.hint.${line.repairType}`}
                className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-md border bg-surface px-3 py-1.5 text-left hover:border-primary focus-visible:outline-2 focus-visible:outline-primary ${
                  line.picked ? 'border-primary' : 'border-border'
                }`}
              >
                <span
                  aria-hidden
                  className={`flex size-5 shrink-0 items-center justify-center rounded-xs border-2 ${
                    line.picked ? 'border-primary bg-primary text-on-primary' : 'border-text-muted'
                  }`}
                >
                  {line.picked ? <Check className="size-3.5" strokeWidth={3} /> : null}
                </span>
                <span>
                  <span className="block text-body font-semibold text-text">{line.label}</span>
                  <span className="block text-small text-text-muted tabular-nums">
                    {line.detail}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      {/* What the counter expects to fix; the technician can change it after the diagnosis. A claim
          repairs what its servisan did, so it has none of its own. */}
      {options.repairTypes.length === 0 || draft.claimOf !== null ? null : (
        <div>
          <p className="mb-1 question">{tn('repair.condition.repairTypes')}</p>
          <ChipGrid
            label={tn('repair.condition.repairTypes')}
            options={options.repairTypes.map((option) => ({
              value: option.id,
              label: optionLabel('repairTypes', option),
            }))}
            isSelected={(id) => draft.repairTypes.includes(id)}
            onToggle={(id) =>
              update(withRepairTypeToggled(draft, id, tn('repair.price.installFee')))
            }
            testId="repair.desk.intake.repairTypes"
          />
          <GradePicker
            questions={gradeQuestions(draft.repairTypes, options.repairTypes, options.grades)}
            picks={draft.grades}
            onPick={(typeId, gradeId) => update({ grades: { ...draft.grades, [typeId]: gradeId } })}
            error={gradeError}
            testId="repair.desk.intake.grade"
          />
        </div>
      )}
      {brief || options.checks.length === 0 ? null : (
        <div>
          <div className="mb-2 flex items-center justify-between gap-4">
            <p className="text-small font-semibold text-text">{tn('repair.condition.checks')}</p>
            <Button
              label={tn('repair.condition.restOk')}
              icon={Check}
              variant="text"
              size="sm"
              className="-mr-2"
              onClick={() => update({ checks: restOfChecksOk(draft.checks, options.checks) })}
              data-testid="repair.desk.intake.restOk"
            />
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(330px,100%),1fr))] gap-x-8 border-t border-border">
            {options.checks.map((option) => {
              const name = optionLabel('checks', option);
              return (
                <div
                  key={option.id}
                  className="flex min-h-12 items-center justify-between gap-4 border-b border-border py-1"
                >
                  <span className="min-w-0 text-body text-text">{name}</span>
                  <Segmented
                    label={name}
                    size="sm"
                    options={CHECKLIST_STATES.map((value) => ({
                      value,
                      label: tn(CHECK_STATE_KEY[value]),
                      tone: CHECK_TONE[value],
                    }))}
                    value={draft.checks[option.id] ?? 'not_checked'}
                    onChange={(state) =>
                      update({ checks: { ...draft.checks, [option.id]: state } })
                    }
                    testId={`repair.desk.intake.check.${option.id}`}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
      {brief ? null : (
        <>
          <AccessoryChips draft={draft} update={update} accessories={options.accessories} />
          <TextArea
            label={tn('repair.condition.notes')}
            value={draft.intakeNotes}
            onChange={(event) => update({ intakeNotes: event.target.value })}
            rows={2}
            data-testid="repair.desk.intake.notes"
          />
          {/* Rarely needed, so one line until it is. */}
          {draft.agreedRisks === null ? (
            <Button
              label={tn('repair.action.agreeRisks')}
              icon={Plus}
              variant="text"
              size="sm"
              edge="start"
              className="self-start"
              onClick={() => update({ agreedRisks: NO_RISKS })}
              data-testid="repair.desk.intake.addRisks"
            />
          ) : (
            <div>
              <p className="mb-1 question">{tn('repair.risks.title')}</p>
              <AgreedRisksFields
                value={draft.agreedRisks}
                onChange={(agreedRisks) => update({ agreedRisks })}
                testId="repair.desk.intake.risks"
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** What was left with the phone, ticked from the store's list (intake and its correction). */
export function AccessoryChips({
  draft,
  update,
  accessories,
}: {
  readonly draft: Pick<IntakeDraft, 'peripherals'>;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  readonly accessories: readonly IntakeOption[];
}): React.JSX.Element | null {
  if (accessories.length === 0) return null;
  return (
    <div>
      <p className="mb-1 question">{tn('repair.condition.peripherals')}</p>
      <ChipGrid
        label={tn('repair.condition.peripherals')}
        options={accessories.map((option) => ({
          value: option.id,
          label: optionLabel('accessories', option),
        }))}
        isSelected={(id) => draft.peripherals.includes(id)}
        onToggle={(id) => update({ peripherals: toggled(draft.peripherals, id) })}
      />
    </div>
  );
}

// ── photos ──────────────────────────────────────────────────────────────────────────────────

function PhotoFields({
  draft,
  angles,
  onTake,
  onTakeMissing,
  showMissing,
}: {
  readonly draft: IntakeDraft;
  readonly angles: readonly IntakeOption[];
  readonly onTake: (angle: IntakeOption) => void;
  /** Takes every missing angle in a row. */
  readonly onTakeMissing: () => void;
  readonly showMissing: boolean;
}): React.JSX.Element {
  const missing = angles.filter((angle) => draft.photos[angle.id] === undefined).length;
  return (
    <div data-testid="repair.desk.intake.photos" tabIndex={-1} className="focus:outline-none">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-body text-text-muted">{tn('repair.photo.intakeHint')}</p>
        {missing > 1 ? (
          <Button
            label={tn('repair.photo.takeAll')}
            icon={Camera}
            size="sm"
            onClick={onTakeMissing}
            data-testid="repair.desk.intake.photo.all"
          />
        ) : null}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-3">
        {angles.map((angle) => (
          <AngleTile
            key={angle.id}
            label={optionLabel('photoAngles', angle)}
            photo={draft.photos[angle.id]}
            missing={showMissing}
            onTake={() => onTake(angle)}
            testId={`repair.desk.intake.photo.${angle.id}`}
          />
        ))}
      </div>
    </div>
  );
}

function AngleTile({
  label,
  photo,
  missing,
  onTake,
  testId,
}: {
  readonly label: string;
  readonly photo: MediaRef | undefined;
  readonly missing: boolean;
  readonly onTake: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const state = usePhotoState(photo === undefined ? null : capturedThumbnailRef(photo));
  return (
    <CaptureTile
      label={label}
      actionLabel={tn(photo === undefined ? 'repair.photo.take' : 'repair.photo.retake')}
      state={photo === undefined ? null : state}
      labels={photoLabels()}
      onCapture={onTake}
      invalid={missing && photo === undefined}
      testId={testId}
    />
  );
}

// ── price ───────────────────────────────────────────────────────────────────────────────────

const EMPTY_LINE: QuoteLineDraft = { kind: 'part', description: '', amount: 0 };
/** On an installation, whose sparepart is picked from Barang. */
const EMPTY_WORK: QuoteLineDraft = { kind: 'labour', description: '', amount: 0 };

/**
 * Under a line the list filled and the counter changed, right under its amount: the list's price,
 * and the way back to it: a discount for those who may give one, else the list's price again.
 */
function ListedPrice({
  note,
  mayDiscount,
  onDiscount,
  onRestore,
  testID,
}: {
  readonly note: ReturnType<typeof askedPriceNote>;
  readonly mayDiscount: boolean;
  readonly onDiscount: (listAmount: number) => void;
  readonly onRestore: (listAmount: number) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  if (note === null) return null;
  const { below } = note;
  return (
    <div
      className="col-span-2 col-start-2 mt-1 flex flex-wrap items-center gap-x-3 text-small"
      data-testid={testID}
    >
      <span className={below ? 'text-warning' : 'text-text-muted'}>{note.text}</span>
      {!below ? null : mayDiscount ? (
        <Button
          edge="start"
          label={tn('repair.price.toDiscount', {
            amount: formatMoney(note.short),
          })}
          variant="text"
          size="sm"
          onClick={() => onDiscount(note.amount)}
          data-testid={`${testID}.toDiscount`}
        />
      ) : (
        <Button
          edge="start"
          label={tn('repair.price.restore', { amount: formatMoney(note.amount) })}
          variant="text"
          size="sm"
          onClick={() => onRestore(note.amount)}
          data-testid={`${testID}.restore`}
        />
      )}
    </div>
  );
}

/** Price lines edited where they stand, a row each; with none yet, one empty row is offered. */
function PriceFields({
  draft,
  update,
  options,
  kinds,
  lineError,
  emptyError,
  totalError,
  downPaymentError,
  deposit,
  accounts,
  methodError,
  referenceError,
  listed,
  onPickPart,
  ready,
  lastPaid,
  now,
}: {
  /** Opens the spareparts to sell on an installation; absent where this person may not see them. */
  readonly onPickPart?: (() => void) | undefined;
  readonly ready: ReadyChoices;
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  readonly options: IntakeOptionLists;
  /** The screen's clock: who is at work today, for the suggested technician. */
  readonly now: number;
  readonly kinds: readonly PriceKind[];
  /** The list's price for each picked repair it prices, by a line's `listed`. */
  readonly listed: ReadonlyMap<string, ListedLine>;
  /** What this customer paid the last time for the same repair; null when nothing matches. */
  readonly lastPaid: LastPaidFact | null;
  readonly lineError: string | undefined;
  /** Said on the first line while nothing is priced at all. */
  readonly emptyError: string | undefined;
  readonly totalError: string | undefined;
  readonly downPaymentError: string | undefined;
  /** The customer's deposit ("Titipan"), offered for the DP while something is left. */
  readonly deposit: PaymentDeposit | null;
  readonly accounts: readonly PaymentAccountRow[];
  /** Said beside the methods when none is picked. */
  readonly methodError: string | undefined;
  readonly referenceError: string | undefined;
}): React.JSX.Element {
  const installs = installsPart(draft);
  // An installation starts from its sparepart, which the button picks.
  const lines = draft.lines.length === 0 && !installs ? [EMPTY_LINE] : draft.lines;
  const setLine = (index: number, patch: Partial<QuoteLineDraft>): void =>
    update({ lines: lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  const toldPrice = toldPriceLeft(draft);
  const named = (line: QuoteLineDraft): boolean =>
    line.part !== undefined || (installs && isFeeLine(line, tn('repair.price.installFee')));
  const addLine = (): void => update({ lines: [...lines, installs ? EMPTY_WORK : EMPTY_LINE] });
  const selectAmount = useSelectOnFocus({});
  // The kind's column fits its choices: Diskon, for whoever may give one, makes it a third wider.
  const columns =
    kinds.length > 2
      ? 'grid-cols-[15rem_minmax(0,1fr)_148px_36px]'
      : 'grid-cols-[10.5rem_minmax(0,1fr)_148px_36px]';
  return (
    <div className="flex flex-col gap-6">
      <div data-testid="repair.desk.intake.lines" tabIndex={-1} className="focus:outline-none">
        {lastPaid === null ? null : (
          <div className="mb-4">
            <LastPaidNote fact={lastPaid} testId="repair.desk.intake.lastPaid" />
          </div>
        )}
        <div
          className={`grid ${columns} items-center gap-x-3 border-b border-border pb-2 text-small font-semibold text-text-muted`}
        >
          <span>{tn('repair.desk.priceKind')}</span>
          <span>{tn('repair.price.description')}</span>
          <span className="text-right">{tn('repair.desk.amountColumn')}</span>
          <span />
        </div>
        {lines.map((line, index) => {
          const incomplete =
            line.description.trim() !== ''
              ? undefined
              : line.amount !== 0
                ? lineError
                : index === 0
                  ? emptyError
                  : undefined;
          // Nothing priced at all: the amount is missing as much as what it is for.
          const unpriced = incomplete !== undefined && line.amount === 0;
          return (
            <div key={index} className="border-b border-border py-2">
              <div className={`grid ${columns} items-center gap-x-3`}>
                {named(line) ? (
                  <span className="text-body text-text">
                    {tn(PRICE_KIND_KEY[line.kind as PriceKind])}
                  </span>
                ) : (
                  <Segmented
                    label={tn('repair.desk.priceKind')}
                    options={lineKinds(kinds, line, installs).map((value) => ({
                      value,
                      label: tn(PRICE_KIND_KEY[value]),
                    }))}
                    value={line.kind as PriceKind}
                    onChange={(kind) => setLine(index, { kind })}
                  />
                )}
                {named(line) ? (
                  // Picked from Barang, or the fee: it keeps its name, only its price changes.
                  <span
                    className="min-w-0 break-words text-body font-semibold text-text"
                    data-testid={`repair.desk.intake.line.${String(index)}.name`}
                  >
                    {line.description}
                  </span>
                ) : (
                  <input
                    aria-label={tn('repair.price.description')}
                    aria-invalid={incomplete !== undefined || undefined}
                    value={line.description}
                    onChange={(event) => setLine(index, { description: event.target.value })}
                    data-testid={`repair.desk.intake.line.${String(index)}.description`}
                    className={`${controlClass(incomplete !== undefined)} h-10`}
                  />
                )}
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body text-text-muted">
                    {tn('repair.desk.currency')}
                  </span>
                  <input
                    aria-label={tn('repair.price.amount')}
                    inputMode="numeric"
                    {...selectAmount}
                    // A discount comes off the total, so its figure carries the minus: "−50.000".
                    value={`${line.kind === 'discount' && line.amount !== 0 ? '\u2212' : ''}${rupiahText(line.amount)}`}
                    onChange={(event) => {
                      if (acceptsRupiahText(event.target.value))
                        setLine(index, { amount: parseRupiah(event.target.value) ?? 0 });
                    }}
                    onKeyDown={(event) => {
                      // Enter on the last amount adds the next line, like a spreadsheet.
                      if (event.key === 'Enter' && !event.ctrlKey && index === lines.length - 1) {
                        event.preventDefault();
                        addLine();
                        // Straight on to the new line's description.
                        requestAnimationFrame(() =>
                          document
                            .querySelector<HTMLElement>(
                              `[data-testid="repair.desk.intake.line.${String(index + 1)}.description"]`,
                            )
                            ?.focus(),
                        );
                      }
                    }}
                    data-testid={`repair.desk.intake.line.${String(index)}.amount`}
                    aria-invalid={unpriced || undefined}
                    className={`${controlClass(unpriced)} tabular h-10 pl-10 text-right`}
                  />
                </div>
                {/* A list line may go even alone: the customer may want it checked first. */}
                {lines.length > 1 || line.listed !== undefined || line.part !== undefined ? (
                  <IconButton
                    icon={Trash2}
                    label={
                      line.description.trim() === ''
                        ? t('core.action.delete')
                        : `${t('core.action.delete')}: ${line.description.trim()}`
                    }
                    onClick={() => update(withoutLine({ ...draft, lines }, index))}
                  />
                ) : (
                  <span />
                )}
                {/* Under the description and price, in the row's own columns. */}
                <ListedPrice
                  note={askedPriceNote(line, listed, kinds.includes('discount'))}
                  mayDiscount={kinds.includes('discount')}
                  onRestore={(amount) => setLine(index, { amount })}
                  onDiscount={(listAmount) =>
                    update({
                      lines: listedAsDiscount(
                        lines,
                        index,
                        listAmount,
                        tn(PRICE_KIND_KEY.discount),
                      ),
                    })
                  }
                  testID={`repair.desk.intake.line.${String(index)}.listed`}
                />
              </div>
              {incomplete === undefined ? null : (
                <div className={`mt-1 grid ${columns} gap-x-3`}>
                  <p className="col-span-2 col-start-2 text-small text-danger">{incomplete}</p>
                </div>
              )}
            </div>
          );
        })}
        <div className="flex items-center justify-between gap-4 pt-3">
          <span className="flex items-center gap-2">
            {installs && onPickPart !== undefined ? (
              <Button
                label={tn('repair.work.pickPart')}
                icon={Plus}
                size="sm"
                onClick={onPickPart}
                data-testid="repair.desk.intake.pickPart"
              />
            ) : null}
            <Button
              label={tn('repair.price.addRow')}
              icon={Plus}
              variant="text"
              size="sm"
              className={installs ? undefined : '-ml-2'}
              onClick={addLine}
              data-testid="repair.desk.intake.addLine"
            />
          </span>
          {/* Ends under the Harga column, not under the delete buttons. */}
          <p className="mr-12 flex items-baseline gap-4">
            <span className="text-body font-semibold text-text">{tn('repair.price.total')}</span>
            <span
              className="tabular text-title font-bold text-text"
              data-testid="repair.desk.intake.total"
            >
              {formatMoney(intakeTotal(draft.lines))}
            </span>
          </p>
        </div>
        {totalError === undefined ? null : (
          <p className="mt-1 mr-12 text-right text-small text-danger">{totalError}</p>
        )}
        {toldPrice === null ? null : (
          <p className="mt-1 mr-12 text-right text-small font-semibold text-warning">
            {tn('repair.aiIntake.toldPrice', { amount: formatMoney(toldPrice) })}
          </p>
        )}
        {!asksDownPayment(draft) ? null : (
          <div className="mt-6 flex flex-wrap gap-x-3 gap-y-4">
            <div className="w-60">
              <MoneyField
                label={tn('repair.price.downPaymentInput')}
                value={draft.downPayment === '' ? null : intakeDownPayment(draft)}
                onChange={(amount) =>
                  update({ downPayment: amount === null ? '' : String(amount) })
                }
                error={downPaymentError}
                data-testid="repair.desk.intake.downPayment"
              />
            </div>
            {intakeDownPayment(draft) > 0 ? (
              <div className="min-w-0 flex-1 basis-80">
                <PaymentMethodField
                  accounts={accounts}
                  deposit={deposit}
                  account={draft.downPaymentAccount}
                  reference={draft.downPaymentReference}
                  onChange={({ account, reference }) =>
                    update({ downPaymentAccount: account, downPaymentReference: reference })
                  }
                  error={methodError}
                  referenceError={referenceError}
                  testId="repair.desk.intake.downPaymentMethod"
                />
              </div>
            ) : null}
          </div>
        )}
      </div>
      <div>
        <p className="mb-1 question">{tn('repair.ticket.readyBy')}</p>
        <Segmented
          label={tn('repair.ticket.readyBy')}
          options={ready.options}
          value={ready.value}
          onChange={(ready) => update({ ready })}
          testId="repair.desk.intake.ready"
        />
      </div>
      <QueueFields draft={draft} update={update} options={options} now={now} />
    </div>
  );
}

/**
 * Whether the customer waits in the store, and who gets the work: the counter picks, the one who
 * suits it best is named under the choice.
 */
function QueueFields({
  draft,
  update,
  options,
  now,
}: {
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  readonly options: IntakeOptionLists;
  readonly now: number;
}): React.JSX.Element {
  const queue = useIntakeQueue(draft, options, update, now);
  return (
    <>
      <Switch
        label={tn('repair.intake.waiting')}
        caption={tn('repair.intake.waitingHint')}
        checked={draft.waiting}
        onChange={queue.setWaiting}
        testId="repair.desk.intake.waiting"
      />
      {queue.assigns ? (
        <div>
          <p className="mb-1 question">{tn('repair.ticket.technician')}</p>
          <Segmented
            label={tn('repair.ticket.technician')}
            options={queue.options}
            value={queue.technician}
            onChange={queue.pickTechnician}
            testId="repair.desk.intake.technician"
          />
          {queue.suggested === null ? null : (
            <p
              className="mt-2 text-small text-text-muted"
              data-testid="repair.desk.intake.suggested"
            >
              {tn('repair.intake.suggested', {
                name: queue.suggested.name,
                facts: technicianFacts(queue.suggested),
              })}
            </p>
          )}
        </div>
      ) : null}
    </>
  );
}

// ── summary ─────────────────────────────────────────────────────────────────────────────────

function Summary({
  draft,
  options,
  ready,
  problemsBy,
  showProblems,
  onJump,
  onSave,
  busy,
  asks,
  error,
}: {
  readonly draft: IntakeDraft;
  readonly options: IntakeOptionLists;
  /** When the phone is promised, as picked. */
  readonly ready: string;
  readonly problemsBy: Readonly<Record<Section, IntakeProblem[]>>;
  readonly showProblems: boolean;
  readonly onJump: (problem: IntakeProblem) => void;
  readonly onSave: () => void;
  readonly busy: boolean;
  /** What the first save of a very small price asks; null otherwise. */
  readonly asks: string | null;
  readonly error: ReactNode;
}): React.JSX.Element {
  const device = [draft.device.brand, draft.device.model].filter((s) => s.trim() !== '').join(' ');
  const taken = options.photoAngles.filter((angle) => draft.photos[angle.id] !== undefined).length;
  const customer =
    draft.customer.kind === 'existing' ? draft.customer.name : draft.customer.name.trim();
  const rows: readonly { key: Section; value: string }[] = [
    { key: 'customer', value: customer },
    { key: 'device', value: device },
    { key: 'condition', value: draft.complaint.trim() },
    {
      key: 'photos',
      value: tn('repair.desk.photoCount', { taken, total: options.photoAngles.length }),
    },
  ];
  // What is missing is said once, beside the field; the summary only marks the section and jumps there.
  const jump = (section: Section, label: string): React.JSX.Element => (
    <button
      type="button"
      onClick={() => onJump(problemsBy[section][0]!)}
      data-testid={`repair.desk.intake.jump.${section}`}
      className="min-h-6 cursor-pointer text-left text-body font-semibold text-danger underline-offset-2 hover:underline"
    >
      {label}
    </button>
  );
  const flagged = (section: Section): boolean => showProblems && problemsBy[section].length > 0;
  const total = intakeTotal(draft.lines);
  const downPayment = intakeDownPayment(draft);
  const balance = intakeBalance(draft);
  return (
    <aside
      className="@container sticky top-2 flex flex-col gap-4 self-start"
      data-testid="repair.desk.intake.summary"
    >
      {/* On a short screen the total and the save button come first, so the list of what is missing
          never pushes them out of sight. */}
      <div className="flex flex-col gap-4 rounded-md border border-border bg-surface p-5 [@media(max-height:40rem)]:flex-col-reverse">
        <dl className="flex flex-col gap-3">
          {rows.map((row) => {
            const missing = problemsBy[row.key];
            return (
              <div key={row.key} className="flex items-start gap-3">
                <span
                  aria-hidden
                  className={
                    missing.length === 0
                      ? 'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-success-bg text-success'
                      : `mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${flagged(row.key) ? 'border-danger' : 'border-border'}`
                  }
                >
                  {missing.length === 0 ? <Check size={12} strokeWidth={3} /> : null}
                </span>
                <div className="min-w-0">
                  <dt className="text-small text-text-muted">{tn(INTAKE_STEP_KEY[row.key])}</dt>
                  <dd className="break-words text-body font-semibold text-text">
                    {flagged(row.key)
                      ? jump(row.key, row.value === '' ? tn('repair.desk.incomplete') : row.value)
                      : row.value === ''
                        ? '–'
                        : holdLastWord(row.value)}
                  </dd>
                </div>
              </div>
            );
          })}
        </dl>
        <hr className="border-border" />
        <div>
          <div>
            <p className="text-small text-text-muted">{tn('repair.price.total')}</p>
            <p className="tabular text-display font-bold text-text">{formatMoney(total)}</p>
            {downPayment > 0 ? (
              <dl
                className="mt-1 flex flex-col gap-1 text-small"
                data-testid="repair.desk.intake.balance"
              >
                <div className="flex justify-between gap-3 text-text-muted">
                  <dt>{tn('repair.price.downPayment')}</dt>
                  <dd className="tabular">{formatMoney(-downPayment)}</dd>
                </div>
                {balance === null ? null : (
                  <div className="flex justify-between gap-3 font-semibold text-text">
                    <dt>{tn('repair.price.balance')}</dt>
                    <dd className="tabular">{formatMoney(balance.amount)}</dd>
                  </div>
                )}
              </dl>
            ) : null}
            <p className="text-small text-text-muted">
              {tn('repair.ticket.readyBy')}: {ready}
            </p>
            {flagged('price') ? (
              <p className="mt-1">{jump('price', tn('repair.desk.incomplete'))}</p>
            ) : null}
          </div>
          {/* The key goes under the button, not on it: on it, a narrow summary or a wider fallback
            font squeezed the label into it. */}
          {asks === null ? null : (
            <p
              role="alert"
              className="mt-5 text-body font-semibold text-text"
              data-testid="repair.desk.intake.asks"
            >
              {asks}
            </p>
          )}
          <Tooltip label={tn('repair.action.openTicket')} shortcut={SAVE_KEYS}>
            <Button
              label={tn('repair.action.openTicket')}
              variant="primary"
              size="lg"
              className="mt-5 w-full"
              onClick={onSave}
              busy={busy}
              data-testid="repair.desk.intake.save"
            />
          </Tooltip>
          <p className="mt-2 flex justify-center">
            <Kbd>{SAVE_KEYS}</Kbd>
          </p>
        </div>
      </div>
      {error}
    </aside>
  );
}
