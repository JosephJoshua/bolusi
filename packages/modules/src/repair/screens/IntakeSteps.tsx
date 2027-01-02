/**
 * The six intake steps the wizard walks through (IntakeWizard.tsx): each edits its part of the one
 * draft through `update` and shows the problems the wizard hands it.
 */
import { CustomerNoteLine } from './CustomerNote.js';
import type { PaymentDeposit } from '../../money/payment-entry.js';
import {
  amountDigits,
  formatMoney,
  formatNumber,
  formatPhone,
  keepNumbersWhole,
  t,
} from '@bolusi/i18n';
import {
  Banner,
  Button,
  Card,
  CoachedView,
  ChipRow,
  Icon,
  ListRow,
  PatternLock,
  RevealWhen,
  PhotoSlot,
  SegmentedControl,
  SwitchRow,
  TextButton,
  InlineAction,
  TextInput,
  ToggleChip,
  border,
  color,
  numeric,
  radius,
  size,
  space,
  type,
  Text,
  TileGrid,
  Rows,
  bleedMargins,
  useBleed,
  NameLine,
} from '@bolusi/ui';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Keyboard, StyleSheet, View, useWindowDimensions } from 'react-native';

import { useAlikeFacts } from '../alike-customers.js';
import { hasRisks, NO_RISKS, risksLines } from '../agreed-risks.js';
import { CHECKLIST_STATES } from '../constants.js';
import { imeiInput } from '../contact.js';
import { useImeiScan } from '../imei-scan.js';
import { modelCaption, useModelPicker } from '../model-picker.js';
import { PATTERN_MIN_DOTS, SCREEN_LOCK_KINDS } from '../screen-lock.js';

import { PHOTO_PROGRESS_KEY, type PhotoProgress } from '../intake-photos.js';
import { tn } from '../i18n.js';
import {
  CHECK_STATE_KEY,
  INTAKE_STEP_KEY,
  LOCK_KIND_KEY,
  PRICE_KIND_KEY,
  optionLabel,
  pickedRepairTypeLabel,
  technicianFacts,
} from '../labels.js';
import { useIntakeQueue } from '../intake-queue.js';
import {
  asksDownPayment,
  asksMessages,
  intakeBalance,
  type IntakeProblem,
  INTAKE_STEPS,
  capturedThumbnailRef,
  checksWithIssue,
  chosenAccessories,
  chosenRepairTypes,
  gradeQuestions,
  intakeDownPayment,
  intakeNeedsVideo,
  intakeTotal,
  acceptsRupiahText,
  phoneText,
  parseRupiah,
  restOfChecksOk,
  toggled,
  signedAmount,
  listedAsDiscount,
  toldPriceLeft,
  withoutLine,
  type IntakeDraft,
  type IntakeStep,
  type QuoteLineDraft,
} from '../flows.js';
import type { VideoMediaRef } from '../../screen-kit/index.js';
import type { PaymentAccountRow } from '../../money/queries.js';
import { PaymentMethodField } from '../../money/screens/PaymentMethodField.js';
import type { IntakeHintsView } from '../intake-hints-view.js';
import {
  useOfferedCustomers,
  type KnownBooking,
  type KnownPhone,
  type SameCustomerAsk,
} from '../intake-known.js';
import type { ReadyChoices } from '../ready-choices.js';
import type { IntakeOption, IntakeOptionLists } from '../intake-options.js';
import { AgreedRisksFields } from './AgreedRisks.js';
import {
  CatalogPhoto,
  DownPaymentRows,
  Fact,
  FactGrid,
  Field,
  ModelPhoto,
  FieldError,
  PhotoThumb,
  Section,
  repairStyles,
} from './parts.js';
import { type PriceKind } from '../flows.js';
import { usePriceKinds } from '../price-change.js';
import type { LastPaidFact } from '../last-paid.js';
import type { ListedLine } from '../listed-quote.js';
import { OwnershipVideoTile } from './video.js';
import { GradePicker } from './GradePicker.js';
import { LastPaidNote } from './LastPaidNote.js';
import { installsPart, isFeeLine, withRepairTypeToggled } from '../install-job.js';
import { askedPriceNote, lineKinds } from '../intake-prices.js';

export interface StepProps {
  readonly draft: IntakeDraft;
  readonly update: (patch: Partial<IntakeDraft>) => void;
  /** The lists this store offers (the owner's, without what the store hides). */
  readonly options: IntakeOptionLists;
  readonly testID: string;
}

/** The first thing a refused step still needs, with a new token each time it is refused. */
export interface RefusedStep {
  readonly problem: IntakeProblem;
  readonly token: object;
}

const RefusedContext = createContext<RefusedStep | null>(null);

/** Tells the step's fields which of them the bottom action was refused for. */
export const RefusedStepProvider = RefusedContext.Provider;

/** A field that comes into sight when the step was refused for want of it. */
export function RefusedField({
  problems,
  children,
}: {
  readonly problems: readonly IntakeProblem[];
  readonly children: ReactNode;
}): React.JSX.Element {
  const refused = useContext(RefusedContext);
  return (
    <RevealWhen
      token={refused !== null && problems.includes(refused.problem) ? refused.token : null}
    >
      {children}
    </RevealWhen>
  );
}

/**
 * A new customer by name and phone, with existing customers whose name or phone fuzzily match
 * offered as the user types, so a returning customer is picked instead of entered twice.
 */
export function CustomerStep({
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
  testID,
}: StepProps & {
  readonly nameError: string | undefined;
  readonly phoneError: string | undefined;
  /** Offers a second number, as an intake and its correction do; absent on a booking. */
  readonly other?: { readonly error: string | undefined } | undefined;
  /** The customer a correction starts from, never offered as a match for itself. */
  readonly currentCustomerId?: string | undefined;
  /** Asking about automatic WhatsApp messages; absent where it is not asked (a correction). */
  readonly messages?:
    | {
        readonly sends: boolean;
        readonly error: string | undefined;
      }
    | undefined;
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
  // The list opens under the field being typed in, where the keyboard leaves it in sight.
  const [typedIn, setTypedIn] = useState<'name' | 'phone'>('name');
  const alike = useAlikeFacts(offered);
  const bleed = useBleed();

  const question =
    messages !== undefined && asksMessages(draft, messages.sends) ? (
      <MessagesQuestion
        agreed={draft.messagesAgreed}
        onAnswer={(messagesAgreed) => update({ messagesAgreed })}
        error={messages.error}
        testID={`${testID}.messages`}
      />
    ) : null;

  const booked =
    bookings.length === 0 ? null : (
      <View style={styles.bookings}>
        {bookings.map((booking) => (
          <Banner
            key={booking.id}
            variant="info"
            icon="calendar"
            message={booking.message}
            actionLabel={tn('repair.booking.useData')}
            onAction={booking.use}
            testID={`${testID}.booking.${booking.id}`}
          />
        ))}
      </View>
    );

  // Their phone stays in the store, so another number may be the only way to reach them.
  const otherPhone =
    other === undefined ? null : draft.otherPhone === null ? (
      <View style={styles.otherPhone}>
        <TextButton
          label={tn('repair.customer.addOther')}
          icon="add"
          onPress={() => update({ otherPhone: '' })}
          testID={`${testID}.addOther`}
        />
      </View>
    ) : (
      <View style={repairStyles.gap}>
        <RefusedField problems={['otherPhone']}>
          <TextInput
            label={tn('repair.customer.otherPhone')}
            placeholder={tn('repair.customer.phoneHint')}
            value={draft.otherPhone}
            onChangeText={(typed) => update({ otherPhone: phoneText(typed) })}
            keyboardType="phone-pad"
            errorMessage={other.error}
            autoFocus={draft.otherPhone === ''}
            testID={`${testID}.otherPhone`}
          />
        </RefusedField>
      </View>
    );

  if (customer.kind === 'existing') {
    return (
      <View>
        <Card testID={`${testID}.picked`}>
          {/* The way back to typing a new customer sits beside the picked one, not a row under it. */}
          <InlineAction
            action={
              // A claim is for the customer whose servisan it is.
              draft.claimOf !== null ? null : (
                <TextButton
                  label={tn('repair.customer.changeShort')}
                  accessibilityLabel={tn('repair.customer.change')}
                  onPress={() =>
                    update({
                      customer: { kind: 'new', name: '', phone: '' },
                      otherPhone: null,
                      messagesAgreed: null,
                    })
                  }
                  testID={`${testID}.change`}
                />
              )
            }
          >
            <Text style={repairStyles.heading}>{customer.name}</Text>
            {customer.phone === null ? null : (
              <Text style={repairStyles.muted}>
                {keepNumbersWhole(formatPhone(customer.phone))}
              </Text>
            )}
          </InlineAction>
          <CustomerNoteLine customerId={customer.customerId} testID={`${testID}.note`} />
        </Card>
        {otherPhone}
        {booked}
        {question}
      </View>
    );
  }

  const matches =
    offered.length === 0 ? null : (
      <RevealWhen token={same?.token ?? null}>
        <Section
          title={tn(asked === null ? 'repair.customer.existing' : 'repair.customer.sameTitle')}
          testID={`${testID}.matches`}
        >
          {asked === null ? null : (
            <Text style={repairStyles.warning} testID={`${testID}.same`}>
              {tn('repair.customer.sameHint')}
            </Text>
          )}
          <Rows style={bleedMargins(bleed)}>
            {offered.map((row) => (
              <ListRow
                bleed={bleed}
                key={row.id}
                primaryText={row.name}
                secondaryText={
                  [
                    ...(row.phone === null ? [] : [keepNumbersWhole(formatPhone(row.phone))]),
                    ...(alike.has(row.id) ? [alike.get(row.id)!] : []),
                  ].join('\n') || undefined
                }
                // The other answer to the question, so it says what a press does.
                trailing={
                  asked === null ? undefined : (
                    <Text style={styles.useRow}>{tn('repair.desk.useCustomer')}</Text>
                  )
                }
                onPress={() => {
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
                  Keyboard.dismiss();
                }}
                testID={`${testID}.match.${row.id}`}
              />
            ))}
          </Rows>
          {asked === null ? null : (
            <View style={repairStyles.gap}>
              <Button
                label={tn('repair.customer.notSame')}
                variant="secondary"
                onPress={() => onNotSame?.()}
                testID={`${testID}.notSame`}
              />
            </View>
          )}
        </Section>
      </RevealWhen>
    );

  return (
    <View>
      <RefusedField problems={['customerName']}>
        <TextInput
          label={tn('repair.customer.name')}
          value={customer.name}
          onChangeText={(name) => {
            setTypedIn('name');
            update({ customer: { ...customer, name } });
          }}
          errorMessage={nameError}
          revealOnFocus="to-top"
          autoCorrect={false}
          autoCapitalize="words"
          testID={`${testID}.name`}
        />
      </RefusedField>
      {typedIn === 'name' ? matches : null}
      <View style={typedIn === 'name' && matches !== null ? styles.afterMatches : repairStyles.gap}>
        <RefusedField problems={['customerPhone']}>
          <TextInput
            label={tn('repair.customer.phoneOptional')}
            placeholder={tn('repair.customer.phoneHint')}
            value={customer.phone}
            onChangeText={(phone) => {
              setTypedIn('phone');
              update({ customer: { ...customer, phone: phoneText(phone) } });
            }}
            keyboardType="phone-pad"
            errorMessage={phoneError}
            revealOnFocus="to-top"
            testID={`${testID}.phone`}
          />
        </RefusedField>
      </View>
      {typedIn === 'phone' ? matches : null}
      {otherPhone}
      {booked}
      {question}
    </View>
  );
}

/** "Boleh kami kabari lewat WhatsApp?": the customer's Ya or Tidak, picked by neither until asked. */
function MessagesQuestion({
  agreed,
  onAnswer,
  error,
  testID,
}: {
  readonly agreed: boolean | null;
  readonly onAnswer: (agreed: boolean) => void;
  readonly error: string | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <RefusedField problems={['messagesAgreed']}>
      <View style={styles.messages} testID={testID}>
        <Text style={styles.messagesQuestion}>{tn('repair.messages.question')}</Text>
        <SegmentedControl
          options={[
            { value: 'yes', label: tn('repair.messages.yes') },
            { value: 'no', label: tn('repair.messages.no') },
          ]}
          value={agreed === null ? '' : agreed ? 'yes' : 'no'}
          onChange={(answer) => onAnswer(answer === 'yes')}
          testID={`${testID}.answer`}
        />
        {error === undefined ? (
          <Text style={repairStyles.caption}>{tn('repair.messages.questionHint')}</Text>
        ) : (
          <FieldError text={error} testID={`${testID}.error`} />
        )}
      </View>
    </RefusedField>
  );
}

/**
 * The phone being taken in. The model comes first and is all most intakes need: as it is typed,
 * models from the phone catalog and from earlier intakes are suggested with their picture, and a
 * model the catalog knows fills in its brand and offers its colours. The field moves to the top
 * of the screen when focused, so the suggestions get the room above the on-screen keyboard.
 * Nothing here is required to match: a model nobody has heard of is typed and kept as it is.
 */
export function DeviceStep({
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
  testID,
}: StepProps & {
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
  const { matched, suggestions, memory, colours, pick, tidyModel } = useModelPicker(device, set);
  const claim = draft.claimOf !== null;
  const fixedImei = draft.claimOf?.imei ?? '';
  const imeiScan = useImeiScan((imei) => set({ imei }));

  return (
    <View>
      {/* A claim is for the phone its servisan repaired: shown as labelled facts, never retyped. */}
      {claim ? (
        <FactGrid>
          {matched === null ? (
            <Fact
              label={tn('repair.device.model')}
              value={`${device.brand} ${device.model}`}
              wide
              testID={`${testID}.claimDevice`}
            />
          ) : null}
          {fixedImei === '' ? null : (
            <Fact
              label={tn('repair.device.imei')}
              value={fixedImei}
              wide
              testID={`${testID}.imei`}
            />
          )}
        </FactGrid>
      ) : (
        <>
          <RefusedField problems={['deviceModel']}>
            <TextInput
              label={tn('repair.device.model')}
              placeholder={tn('repair.device.modelHint')}
              value={device.model}
              onChangeText={(value) => set({ model: value })}
              onBlur={tidyModel}
              errorMessage={modelError}
              autoCorrect={false}
              revealOnFocus="to-top"
              testID={`${testID}.model`}
            />
          </RefusedField>
          {suggestions.length > 0 ? (
            <Rows style={styles.modelList} testID={`${testID}.models`}>
              {suggestions.map((row) => (
                <ListRow
                  key={row.key}
                  leading={
                    <ModelPhoto photo={row.photo} testID={`${testID}.model.${row.key}.photo`} />
                  }
                  primaryText={row.model}
                  secondaryText={modelCaption(row)}
                  onPress={() => {
                    pick(row);
                    Keyboard.dismiss();
                  }}
                  testID={`${testID}.model.${row.key}`}
                />
              ))}
            </Rows>
          ) : null}
        </>
      )}
      {matched !== null ? (
        <View style={styles.modelMatch} testID={`${testID}.modelMatch`}>
          <ModelPhoto photo={matched.photo} large testID={`${testID}.modelMatch.photo`} />
          <View style={repairStyles.rowText}>
            <Text style={styles.reviewStrong}>
              {matched.brand} {matched.model}
            </Text>
            {matched.announcedYear === null ? null : (
              <Text style={repairStyles.muted}>
                {tn('repair.device.released', { year: String(matched.announcedYear) })}
              </Text>
            )}
            {memory.length === 0 ? null : (
              <Text style={repairStyles.muted} testID={`${testID}.modelMatch.memory`}>
                {memory.join(' · ')}
              </Text>
            )}
          </View>
        </View>
      ) : null}
      {claim ? null : (
        <View style={repairStyles.gap}>
          <RefusedField problems={['deviceBrand']}>
            <TextInput
              label={tn('repair.device.brand')}
              value={device.brand}
              onChangeText={(value) => set({ brand: value })}
              errorMessage={brandError}
              autoCorrect={false}
              testID={`${testID}.brand`}
            />
          </RefusedField>
          {/* Quick picks only while the brand is still open; a catalog model already gave it. */}
          {matched !== null ? null : (
            <View style={styles.suggestions}>
              <ChipRow testID={`${testID}.brandChoices`}>
                {options.brands.map((option) => {
                  const choice = optionLabel('brands', option);
                  return (
                    <ToggleChip
                      key={option.id}
                      label={choice}
                      selected={device.brand === choice}
                      onToggle={() => set({ brand: device.brand === choice ? '' : choice })}
                      testID={`${testID}.brandChoice.${choice}`}
                    />
                  );
                })}
              </ChipRow>
            </View>
          )}
        </View>
      )}
      {brief ? null : (
        <>
          <View style={repairStyles.gap}>
            <TextInput
              label={tn('repair.device.colorField')}
              value={device.color}
              onChangeText={(color) => set({ color })}
              autoCorrect={false}
              testID={`${testID}.color`}
            />
            {colours.length === 0 ? null : (
              <View style={styles.suggestions}>
                <ChipRow testID={`${testID}.colours`}>
                  {colours.map((colour) => (
                    <ToggleChip
                      key={colour}
                      label={colour}
                      selected={device.color === colour}
                      onToggle={() => set({ color: device.color === colour ? '' : colour })}
                      testID={`${testID}.colour.${colour}`}
                    />
                  ))}
                </ChipRow>
              </View>
            )}
          </View>
          <View style={repairStyles.gap}>
            {/* A claim's phone keeps the IMEI its servisan wrote down: shown, never retyped. */}
            {fixedImei === '' ? (
              <RefusedField problems={['deviceImei']}>
                <TextInput
                  label={tn('repair.device.imeiField')}
                  value={device.imei}
                  onChangeText={(imei) => {
                    imeiScan.clearProblem();
                    set({ imei: imeiInput(imei) });
                  }}
                  keyboardType="number-pad"
                  errorMessage={imeiScan.problem ?? imeiError}
                  testID={`${testID}.imei`}
                />
              </RefusedField>
            ) : null}
            {fixedImei === '' && imeiScan.scan !== undefined ? (
              <View style={styles.inlineAction}>
                <TextButton
                  label={tn('repair.device.scanImei')}
                  icon="scan"
                  onPress={imeiScan.scan}
                  testID={`${testID}.scanImei`}
                />
              </View>
            ) : null}
            {knownPhone === null ? null : (
              <View style={repairStyles.gap}>
                <Banner
                  variant={knownPhone.tone}
                  message={knownPhone.message}
                  {...(onOpenTicket === undefined
                    ? {}
                    : {
                        actionLabel: tn('repair.device.openStillHere'),
                        onAction: () => onOpenTicket(knownPhone.ticketId),
                      })}
                  testID={`${testID}.stillHere`}
                />
              </View>
            )}
          </View>
          <RefusedField problems={['screenLock']}>
            <ScreenLockField
              kind={device.lockKind}
              value={device.passcode}
              onChange={(lockKind, passcode) =>
                update({ device: { ...draft.device, lockKind, passcode } })
              }
              error={lockError}
              testID={`${testID}.lock`}
            />
          </RefusedField>
        </>
      )}
    </View>
  );
}

/**
 * How the phone is unlocked: nothing, a PIN, a password, or a pattern drawn on the pad the way the
 * customer draws it. A typed PIN or password stays hidden, so it is not read over the counter, with
 * an eye button to check it with the customer.
 */
function ScreenLockField({
  kind,
  value,
  onChange,
  error,
  testID,
}: {
  readonly kind: IntakeDraft['device']['lockKind'];
  readonly value: string;
  readonly onChange: (kind: IntakeDraft['device']['lockKind'], value: string) => void;
  /** Set when a lock kind is chosen but nothing was entered for it. */
  readonly error: string | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const [tooShort, setTooShort] = useState(false);
  const revealLabels = { show: tn('repair.passcode.show'), hide: tn('repair.passcode.hide') };
  return (
    <View style={repairStyles.gap} testID={testID}>
      <Text style={styles.fieldLabel}>{tn('repair.device.passcode')}</Text>
      <SegmentedControl
        options={(['none', ...SCREEN_LOCK_KINDS] as const).map((option) => ({
          value: option,
          label: tn(LOCK_KIND_KEY[option]),
        }))}
        value={kind}
        onChange={(next) => {
          setTooShort(false);
          if (next !== kind) onChange(next, '');
        }}
        testID={`${testID}.kind`}
      />
      {kind === 'pin' ? (
        <View style={styles.suggestions}>
          <TextInput
            label={tn('repair.lock.pinField')}
            value={value}
            onChangeText={(text) => onChange('pin', text.replace(/\D/g, ''))}
            keyboardType="number-pad"
            secureTextEntry
            revealLabels={revealLabels}
            errorMessage={error}
            autoFocus
            testID={`${testID}.pin`}
          />
        </View>
      ) : null}
      {kind === 'password' ? (
        <View style={styles.suggestions}>
          <TextInput
            label={tn('repair.lock.passwordField')}
            value={value}
            onChangeText={(text) => onChange('password', text)}
            secureTextEntry
            revealLabels={revealLabels}
            errorMessage={error}
            autoFocus
            testID={`${testID}.password`}
          />
        </View>
      ) : null}
      {kind === 'pattern' ? (
        // Set apart from the lock buttons above, close to the pad it explains.
        <View style={styles.patternBlock}>
          <Text
            style={[
              tooShort || error !== undefined ? styles.patternProblem : repairStyles.muted,
              styles.patternHint,
            ]}
            testID={`${testID}.pattern.hint`}
          >
            {tooShort ? tn('repair.lock.patternShort') : (error ?? tn('repair.lock.patternHint'))}
          </Text>
          <View style={styles.patternPad}>
            <PatternLock
              value={value}
              onChange={(drawn) => {
                // A pattern shorter than Android allows was not finished: draw it again.
                const finished = drawn.length >= PATTERN_MIN_DOTS;
                setTooShort(!finished);
                onChange('pattern', finished ? drawn : '');
              }}
              accessibilityLabel={tn('repair.lock.patternLabel')}
              testID={`${testID}.pattern`}
            />
          </View>
          {value === '' ? null : (
            <View style={styles.patternActions}>
              <TextButton
                label={tn('repair.lock.patternRedo')}
                onPress={() => onChange('pattern', '')}
                testID={`${testID}.pattern.redo`}
              />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

export function ConditionStep({
  draft,
  update,
  options,
  complaintError,
  gradeError,
  hints,
  brief = false,
  testID,
}: StepProps & {
  readonly complaintError: string | undefined;
  readonly gradeError?: string | undefined;
  /** A booking: what is wrong and the repairs asked for, before anyone checks the phone. */
  readonly brief?: boolean | undefined;
  /** What like servisan of this phone turned out to be; null when there is nothing to show. */
  readonly hints: IntakeHintsView | null;
}): React.JSX.Element {
  const { width, fontScale } = useWindowDimensions();
  const stackChecks = width - CHECK_ROW_CHROME < CHECK_ROW_TEXT * fontScale;
  const toggleRepairType = (item: string): void =>
    update(withRepairTypeToggled(draft, item, tn('repair.price.installFee')));
  return (
    <View>
      <RefusedField problems={['complaint']}>
        <TextInput
          label={tn('repair.condition.complaint')}
          value={draft.complaint}
          onChangeText={(complaint) => update({ complaint })}
          errorMessage={complaintError}
          multiline
          testID={`${testID}.complaint`}
        />
      </RefusedField>
      {/* A suggestion from the store's own past servisan; a press picks that repair below. */}
      {hints === null ? null : (
        <View style={styles.hints} testID={`${testID}.hints`}>
          <Text style={styles.hintBasis}>{hints.basis}</Text>
          <Rows>
            {hints.lines.map((line) => (
              <ListRow
                key={line.repairType}
                primaryText={line.label}
                secondaryText={line.detail}
                checked={line.picked}
                onPress={() => toggleRepairType(line.repairType)}
                testID={`${testID}.hint.${line.repairType}`}
              />
            ))}
          </Rows>
        </View>
      )}
      {/* What the counter expects to fix; the technician can change it after the diagnosis. A claim
          repairs what its servisan did, so it has none of its own. */}
      {options.repairTypes.length === 0 || draft.claimOf !== null ? null : (
        <Section title={tn('repair.condition.repairTypes')}>
          <ChipRow testID={`${testID}.repairTypes`}>
            {options.repairTypes.map((option) => (
              <ToggleChip
                key={option.id}
                label={optionLabel('repairTypes', option)}
                selected={draft.repairTypes.includes(option.id)}
                onToggle={() => toggleRepairType(option.id)}
                testID={`${testID}.repairType.${option.id}`}
              />
            ))}
          </ChipRow>
          <RefusedField problems={['grade']}>
            <GradePicker
              questions={gradeQuestions(draft.repairTypes, options.repairTypes, options.grades)}
              picks={draft.grades}
              onPick={(typeId, gradeId) =>
                update({ grades: { ...draft.grades, [typeId]: gradeId } })
              }
              error={gradeError}
              testID={`${testID}.grade`}
            />
          </RefusedField>
        </Section>
      )}
      {brief || options.checks.length === 0 ? null : (
        <Section
          title={tn('repair.condition.checks')}
          action={
            <TextButton
              label={tn('repair.condition.restOk')}
              icon="check"
              onPress={() => update({ checks: restOfChecksOk(draft.checks, options.checks) })}
              testID={`${testID}.restOk`}
            />
          }
        >
          {options.checks.map((option, index) => (
            // One line per check: the name on the left, its state lined up on the right, so the
            // column of choices reads straight down. On a narrow phone or a large system font the
            // states do not fit beside the name, and squeezing them cut "Tidak dicek" to "Tidak"
            // on the first Android run; there the states go under the name instead.
            <View
              key={option.id}
              style={[
                styles.check,
                stackChecks ? styles.checkStacked : null,
                index === 0 ? null : styles.checkDivider,
              ]}
              testID={`${testID}.checkRow.${option.id}`}
            >
              <Text style={[styles.checkLabel, stackChecks ? null : styles.checkLabelBeside]}>
                {optionLabel('checks', option)}
              </Text>
              <SegmentedControl
                options={CHECKLIST_STATES.map((value) => ({
                  value,
                  label: tn(CHECK_STATE_KEY[value]),
                }))}
                value={draft.checks[option.id] ?? 'not_checked'}
                onChange={(state) => update({ checks: { ...draft.checks, [option.id]: state } })}
                size="compact"
                layout="inline"
                testID={`${testID}.check.${option.id}`}
              />
            </View>
          ))}
        </Section>
      )}
      {brief ? null : (
        <>
          <AccessoriesSection
            draft={draft}
            update={update}
            accessories={options.accessories}
            testID={testID}
          />
          <View style={repairStyles.gap}>
            <TextInput
              label={tn('repair.condition.notes')}
              value={draft.intakeNotes}
              onChangeText={(intakeNotes) => update({ intakeNotes })}
              multiline
              testID={`${testID}.notes`}
            />
          </View>
          {/* Rarely needed, so one line until it is. */}
          {draft.agreedRisks === null ? (
            <View style={styles.otherPhone}>
              <TextButton
                label={tn('repair.action.agreeRisks')}
                icon="add"
                onPress={() => update({ agreedRisks: NO_RISKS })}
                testID={`${testID}.addRisks`}
              />
            </View>
          ) : (
            <Section title={tn('repair.risks.title')}>
              <AgreedRisksFields
                value={draft.agreedRisks}
                onChange={(agreedRisks) => update({ agreedRisks })}
                testID={`${testID}.risks`}
              />
            </Section>
          )}
        </>
      )}
    </View>
  );
}

/** What was left with the phone, ticked from the store's list (intake and its correction). */
export function AccessoriesSection({
  draft,
  update,
  accessories,
  testID,
}: Pick<StepProps, 'update' | 'testID'> & {
  readonly draft: Pick<IntakeDraft, 'peripherals'>;
  readonly accessories: readonly IntakeOption[];
}): React.JSX.Element | null {
  if (accessories.length === 0) return null;
  return (
    <Section title={tn('repair.condition.peripherals')}>
      <ChipRow testID={`${testID}.peripherals`}>
        {accessories.map((option) => (
          <ToggleChip
            key={option.id}
            label={optionLabel('accessories', option)}
            selected={draft.peripherals.includes(option.id)}
            onToggle={() => update({ peripherals: toggled(draft.peripherals, option.id) })}
            testID={`${testID}.peripheral.${option.id}`}
          />
        ))}
      </ChipRow>
    </Section>
  );
}

export function PhotosStep({
  draft,
  angles,
  progress,
  onTake,
  needsVideo,
  onRecordVideo,
  onPlayVideo,
  testID,
}: {
  readonly draft: IntakeDraft;
  readonly angles: readonly IntakeOption[];
  /** What is still being kept, and what could not be. */
  readonly progress: ReadonlyMap<string, PhotoProgress>;
  readonly onTake: (angle: IntakeOption) => void;
  /** A picked repair type asks for the ownership video, taken here with the photos. */
  readonly needsVideo: boolean;
  readonly onRecordVideo: (() => void) | undefined;
  readonly onPlayVideo: ((video: VideoMediaRef) => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View>
      <View>
        <TileGrid testID={`${testID}.grid`}>
          {angles.map((angle) => {
            const slot = angle.id;
            const photo = draft.photos[slot];
            const state = progress.get(slot);
            return (
              <PhotoSlot
                key={slot}
                label={optionLabel('photoAngles', angle)}
                actionLabel={tn(photo === undefined ? 'repair.photo.take' : 'repair.photo.retake')}
                image={
                  photo === undefined ? null : (
                    <PhotoThumb
                      photo={capturedThumbnailRef(photo)}
                      testID={`${testID}.thumb.${slot}`}
                    />
                  )
                }
                progress={
                  state === undefined
                    ? undefined
                    : { failed: state === 'failed', label: tn(PHOTO_PROGRESS_KEY[state]) }
                }
                onPress={() => onTake(angle)}
                testID={`${testID}.slot.${slot}`}
              />
            );
          })}
        </TileGrid>
      </View>
      {needsVideo ? (
        <View style={styles.videoSection} testID={`${testID}.video`}>
          <Text style={styles.sectionTitle}>{tn('repair.video.title')}</Text>
          <OwnershipVideoTile
            video={draft.ownershipVideo}
            onRecord={onRecordVideo}
            onPlay={onPlayVideo}
            testID={`${testID}.video.tile`}
          />
        </View>
      ) : null}
    </View>
  );
}

const EMPTY_LINE: QuoteLineDraft = { kind: 'part', description: '', amount: 0 };
/** On an installation, whose sparepart is picked from Barang. */
const EMPTY_WORK: QuoteLineDraft = { kind: 'labour', description: '', amount: 0 };

/** "650.000" for 650000, empty for nothing typed yet: the amount reads as the customer hears it. */
const unpricedPart = (line: QuoteLineDraft): boolean =>
  line.part !== undefined && line.part.price === null && line.amount === 0;

function amountText(amount: number): string {
  return amount === 0 ? '' : formatNumber(amount);
}

/**
 * Under a line the list filled and the counter changed: the list's price in words and, under it,
 * the way back to it beside the words: a discount for those who may give one, else the list's
 * price again.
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
    <View style={styles.listed} testID={testID}>
      <InlineAction
        // Two sentences: they keep the whole width, the button under them.
        besideMax={below && !mayDiscount ? 0 : undefined}
        action={
          !below ? null : mayDiscount ? (
            <TextButton
              label={tn('repair.price.toDiscountShort')}
              onPress={() => onDiscount(note.amount)}
              testID={`${testID}.toDiscount`}
            />
          ) : (
            <TextButton
              label={tn('repair.price.restoreShort')}
              accessibilityLabel={tn('repair.price.restore', { amount: formatMoney(note.amount) })}
              onPress={() => onRestore(note.amount)}
              testID={`${testID}.restore`}
            />
          )
        }
      >
        <Text style={below ? styles.listedBelow : styles.listedNote}>{note.text}</Text>
      </InlineAction>
    </View>
  );
}

/**
 * A line the list filled (or the discount made from it) as one row: what it is and what it costs,
 * so the counter reads the whole bill at a glance. "Ubah" opens it as a full line.
 */
function CompactLine({
  line,
  testID,
  index,
  children,
  onEdit,
  onRemove,
}: {
  readonly line: QuoteLineDraft;
  readonly testID: string;
  readonly index: number;
  readonly children?: React.ReactNode;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}): React.JSX.Element {
  return (
    <Card testID={`${testID}.line.${index}`}>
      <NameLine
        name={line.description}
        end={
          <Text style={styles.compactAmount} testID={`${testID}.lineAmount.${index}`}>
            {formatMoney(signedAmount(line.kind, line.amount))}
          </Text>
        }
        testID={`${testID}.lineName.${index}`}
      />
      {children}
      <View style={styles.compactActions}>
        <TextButton
          label={tn('repair.price.editLine')}
          onPress={onEdit}
          testID={`${testID}.edit.${index}`}
        />
        <TextButton
          label={t('core.action.delete')}
          icon="remove"
          tone="danger"
          onPress={onRemove}
          testID={`${testID}.remove.${index}`}
        />
      </View>
    </Card>
  );
}

/**
 * Price lines edited where they stand, so nothing typed waits on a separate "add" press to count.
 * With no lines yet one empty line is shown; it joins the draft only once something is typed.
 */
export function PriceStep({
  draft,
  update,
  options,
  lineError,
  emptyError,
  partError,
  feeError,
  priceError,
  downPaymentError,
  deposit,
  accounts,
  referenceError,
  methodError,
  listed,
  onPickPart,
  ready,
  lastPaid,
  now,
  testID,
}: StepProps & {
  /** Opens the spareparts to sell on an installation; absent where this person may not see them. */
  readonly onPickPart?: (() => void) | undefined;
  readonly ready: ReadyChoices;
  /** The screen's clock: who is at work today, for the suggested technician. */
  readonly now: number;
  /** The list's price for each picked repair it prices, by a line's `listed`. */
  readonly listed: ReadonlyMap<string, ListedLine>;
  /** What this customer paid the last time for the same repair; null when nothing matches. */
  readonly lastPaid: LastPaidFact | null;
  readonly lineError: string | undefined;
  /** Said on the first line while nothing is priced at all. */
  readonly emptyError: string | undefined;
  /** On an installation: no sparepart picked, or no fee for fitting it. */
  readonly partError: string | undefined;
  readonly feeError: string | undefined;
  /** A sparepart without a Jual price that nobody priced. */
  readonly priceError: string | undefined;
  readonly downPaymentError: string | undefined;
  /** The customer's deposit ("Titipan"), offered for the DP while something is left. */
  readonly deposit: PaymentDeposit | null;
  /** The store's payment methods besides cash, for how the DP came in. */
  readonly accounts: readonly PaymentAccountRow[];
  /** Said beside the methods when none is picked. */
  readonly methodError: string | undefined;
  readonly referenceError: string | undefined;
}): React.JSX.Element {
  const kinds = usePriceKinds();
  const installs = installsPart(draft);
  // An installation starts from its sparepart, which the button picks.
  const lines = draft.lines.length === 0 && !installs ? [EMPTY_LINE] : draft.lines;
  const feeLine = lines.findIndex((line) => line.kind === 'labour');
  // With no line to say it on, a missing fee is said beside the sparepart.
  const noPart = partError ?? (feeLine < 0 ? feeError : undefined);
  const named = (line: QuoteLineDraft): boolean =>
    line.part !== undefined || (installs && isFeeLine(line, tn('repair.price.installFee')));
  const toldPrice = toldPriceLeft(draft);
  const descriptionError = (line: QuoteLineDraft, index: number): string | undefined =>
    line.description.trim() !== ''
      ? undefined
      : line.amount !== 0
        ? lineError
        : index === 0
          ? emptyError
          : undefined;
  const setLine = (index: number, patch: Partial<QuoteLineDraft>): void =>
    update({ lines: lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  // Lines opened with "Ubah": the rest of the list's lines stay one row each.
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const fromList = (line: QuoteLineDraft | undefined): boolean =>
    line?.listed !== undefined || line?.part !== undefined;
  const compact = (line: QuoteLineDraft, index: number): boolean =>
    !opened.has(index) &&
    line.description.trim() !== '' &&
    // A sparepart without a Jual price is priced by hand.
    line.part?.price !== null &&
    (fromList(line) || (line.kind === 'discount' && fromList(lines[index - 1])));
  const remove = (index: number): void => {
    setOpened(new Set());
    update(withoutLine({ ...draft, lines }, index));
  };
  const listedPrice = (line: QuoteLineDraft, index: number): React.JSX.Element => (
    <ListedPrice
      note={askedPriceNote(line, listed, kinds.includes('discount'))}
      mayDiscount={kinds.includes('discount')}
      // Back at the list's price, the line folds to one row again, so the total comes into view.
      onRestore={(amount) => {
        setOpened(new Set());
        setLine(index, { amount });
      }}
      onDiscount={(listAmount) => {
        setOpened(new Set());
        update({
          lines: listedAsDiscount(lines, index, listAmount, tn(PRICE_KIND_KEY.discount)),
        });
      }}
      testID={`${testID}.listed.${index}`}
    />
  );

  return (
    <View>
      {lastPaid === null ? null : <LastPaidNote fact={lastPaid} testID={`${testID}.lastPaid`} />}
      {lines.map((line, index) => (
        <View key={index} style={index === 0 ? undefined : repairStyles.gap}>
          {compact(line, index) ? (
            <CompactLine
              line={line}
              index={index}
              testID={testID}
              onEdit={() => setOpened((open) => new Set(open).add(index))}
              onRemove={() => remove(index)}
            >
              {listedPrice(line, index)}
            </CompactLine>
          ) : (
            <Card testID={`${testID}.line.${index}`}>
              {named(line) ? (
                // Picked from Barang, or the fee: it keeps its name, only its price changes.
                <NameLine name={line.description} testID={`${testID}.lineName.${index}`} />
              ) : (
                <SegmentedControl
                  options={lineKinds(kinds, line, installs).map((value) => ({
                    value,
                    label: tn(PRICE_KIND_KEY[value]),
                  }))}
                  value={line.kind as PriceKind}
                  onChange={(kind) => setLine(index, { kind })}
                  testID={`${testID}.kind.${index}`}
                />
              )}
              {named(line) ? null : (
                <View style={repairStyles.gap}>
                  <RefusedField
                    problems={
                      line.description.trim() !== ''
                        ? []
                        : line.amount !== 0
                          ? ['incompleteLine']
                          : index === 0
                            ? ['quoteLines']
                            : []
                    }
                  >
                    <TextInput
                      label={tn('repair.price.description')}
                      value={line.description}
                      onChangeText={(description) => setLine(index, { description })}
                      errorMessage={descriptionError(line, index)}
                      testID={`${testID}.description.${index}`}
                    />
                  </RefusedField>
                </View>
              )}
              <View style={repairStyles.gap}>
                <RefusedField
                  problems={
                    index === feeLine
                      ? ['installFee']
                      : unpricedPart(line)
                        ? ['installPartPrice']
                        : []
                  }
                >
                  <TextInput
                    label={tn('repair.price.amount')}
                    // A discount comes off the total, so it reads as one: "−Rp".
                    prefix={`${line.kind === 'discount' ? '\u2212' : ''}${tn('repair.desk.currency')}`}
                    value={amountText(line.amount)}
                    onChangeText={(text) => {
                      if (acceptsRupiahText(text))
                        setLine(index, { amount: parseRupiah(text) ?? 0 });
                    }}
                    keyboardType="number-pad"
                    selectTextOnFocus
                    errorMessage={
                      index === feeLine ? feeError : unpricedPart(line) ? priceError : undefined
                    }
                    testID={`${testID}.amount.${index}`}
                  />
                </RefusedField>
                {listedPrice(line, index)}
              </View>
              {/* A list line may go even alone: the customer may want it checked first, at Rp 0. */}
              {lines.length > 1 || fromList(line) ? (
                <View style={styles.remove}>
                  <TextButton
                    label={t('core.action.delete')}
                    icon="remove"
                    tone="danger"
                    onPress={() => remove(index)}
                    edge="end"
                    testID={`${testID}.remove.${index}`}
                  />
                </View>
              ) : null}
            </Card>
          )}
        </View>
      ))}
      {installs && onPickPart !== undefined ? (
        <View style={lines.length === 0 ? undefined : repairStyles.gap}>
          <RefusedField problems={feeLine < 0 ? ['installPart', 'installFee'] : ['installPart']}>
            <Button
              label={tn('repair.work.pickPart')}
              variant="secondary"
              onPress={onPickPart}
              testID={`${testID}.pickPart`}
            />
            {noPart === undefined ? null : (
              <View style={styles.partProblem} testID={`${testID}.partProblem`}>
                <Icon name="warning" size={size.iconChip} color={color.danger} />
                <Text style={styles.patternProblem}>{noPart}</Text>
              </View>
            )}
          </RefusedField>
        </View>
      ) : null}
      <View style={repairStyles.gap}>
        <TextButton
          label={tn('repair.price.addRow')}
          icon="add"
          onPress={() => update({ lines: [...lines, installs ? EMPTY_WORK : EMPTY_LINE] })}
          testID={`${testID}.addRow`}
        />
      </View>
      <CoachedView style={[repairStyles.row, styles.total]} testID={`${testID}.toPay`}>
        <Text style={styles.reviewStrong}>{tn('repair.price.total')}</Text>
        <Text style={repairStyles.heading} testID={`${testID}.total`}>
          {formatMoney(intakeTotal(draft.lines))}
        </Text>
      </CoachedView>
      {toldPrice === null ? null : (
        <Text style={styles.toldPrice} testID={`${testID}.toldPrice`}>
          {tn('repair.aiIntake.toldPrice', { amount: formatMoney(toldPrice) })}
        </Text>
      )}
      {!asksDownPayment(draft) ? null : (
        <View style={repairStyles.gap}>
          <RefusedField problems={['downPaymentAboveTotal', 'downPaymentDeposit']}>
            <TextInput
              label={tn('repair.price.downPaymentInput')}
              prefix={tn('repair.desk.currency')}
              value={amountText(intakeDownPayment(draft))}
              onChangeText={(text) => {
                if (acceptsRupiahText(text)) update({ downPayment: amountDigits(text) });
              }}
              keyboardType="number-pad"
              selectTextOnFocus
              errorMessage={downPaymentError}
              testID={`${testID}.downPaymentInput`}
            />
          </RefusedField>
        </View>
      )}
      {intakeDownPayment(draft) > 0 ? (
        <View style={repairStyles.gap}>
          <RefusedField problems={['downPaymentMethod', 'downPaymentReference']}>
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
              testID={`${testID}.downPaymentMethod`}
            />
          </RefusedField>
        </View>
      ) : null}
      <DownPaymentRows
        total={intakeTotal(draft.lines)}
        balance={intakeBalance(draft)}
        downPayment={intakeDownPayment(draft)}
        typing
        testID={testID}
      />
      <Section title={tn('repair.ticket.readyBy')}>
        <SegmentedControl
          options={ready.options}
          value={ready.value}
          onChange={(ready) => update({ ready })}
          testID={`${testID}.ready`}
        />
      </Section>
      <QueueChoices draft={draft} update={update} options={options} now={now} testID={testID} />
    </View>
  );
}

/**
 * Whether the customer waits in the store, and who gets the work: the counter picks, the one who
 * suits it best is named under the choice.
 */
function QueueChoices({
  draft,
  update,
  options,
  now,
  testID,
}: Pick<StepProps, 'draft' | 'update' | 'options' | 'testID'> & {
  readonly now: number;
}): React.JSX.Element {
  const queue = useIntakeQueue(draft, options, update, now);
  return (
    <>
      <View style={repairStyles.gap}>
        <SwitchRow
          label={tn('repair.intake.waiting')}
          caption={tn('repair.intake.waitingHint')}
          value={draft.waiting}
          onValueChange={queue.setWaiting}
          testID={`${testID}.waiting`}
        />
      </View>
      {queue.assigns ? (
        <Section title={tn('repair.ticket.technician')}>
          <SegmentedControl
            options={queue.options}
            value={queue.technician}
            onChange={queue.pickTechnician}
            testID={`${testID}.technician`}
          />
          {queue.suggested === null ? null : (
            <Text style={repairStyles.muted} testID={`${testID}.suggested`}>
              {tn('repair.intake.suggested', {
                name: queue.suggested.name,
                facts: technicianFacts(queue.suggested),
              })}
            </Text>
          )}
        </Section>
      ) : null}
    </>
  );
}

export function ReviewStep({
  draft,
  options,
  ready,
  onEdit,
  photoStrip,
  testID,
}: {
  readonly draft: IntakeDraft;
  readonly options: IntakeOptionLists;
  /** When the phone is promised, as picked. */
  readonly ready: string;
  readonly onEdit: (step: number) => void;
  /** The captured photos as a strip that opens full screen (the wizard owns the viewer). */
  readonly photoStrip: React.ReactNode;
  readonly testID: string;
}): React.JSX.Element {
  const issues = checksWithIssue(draft, options.checks);
  const accessories = chosenAccessories(draft, options.accessories);
  const repairTypes = chosenRepairTypes(draft, options.repairTypes);
  const section = (step: IntakeStep, children: React.ReactNode): React.JSX.Element => (
    <Section
      title={tn(INTAKE_STEP_KEY[step])}
      action={
        <TextButton
          label={t('core.action.edit')}
          icon="edit"
          onPress={() => onEdit(INTAKE_STEPS.indexOf(step))}
          testID={`${testID}.edit.${step}`}
        />
      }
    >
      {children}
    </Section>
  );
  return (
    <View>
      {section(
        'customer',
        <>
          <Text style={styles.reviewStrong} testID={`${testID}.customer`}>
            {draft.customer.name}
          </Text>
          {draft.customer.phone === null || draft.customer.phone === '' ? null : (
            <Text style={repairStyles.muted}>
              {keepNumbersWhole(formatPhone(draft.customer.phone))}
            </Text>
          )}
        </>,
      )}
      {section(
        'device',
        <>
          <CoachedView style={styles.reviewDevice} testID={`${testID}.phone`}>
            <CatalogPhoto
              brand={draft.device.brand}
              model={draft.device.model}
              testID={`${testID}.devicePhoto`}
            />
            <Text
              style={[styles.reviewStrong, styles.reviewDeviceName]}
              testID={`${testID}.device`}
            >
              {[draft.device.brand, draft.device.model, draft.device.color]
                .filter((s) => s.trim() !== '')
                .join(' ')}
            </Text>
          </CoachedView>
          {draft.device.imei === '' ? null : (
            <Field label={tn('repair.device.imei')} value={keepNumbersWhole(draft.device.imei)} />
          )}
          {/* Which lock was noted, not the code itself: the review is read out at the counter. */}
          {draft.device.lockKind === 'none' || draft.device.passcode === '' ? null : (
            <Field
              label={tn('repair.device.passcodeLabel')}
              value={tn(LOCK_KIND_KEY[draft.device.lockKind])}
              testID={`${testID}.lock`}
            />
          )}
        </>,
      )}
      {section(
        'condition',
        <>
          <Text style={styles.reviewText}>{draft.complaint}</Text>
          {draft.intakeNotes.trim() === '' ? null : (
            <Text style={styles.reviewText}>{draft.intakeNotes.trim()}</Text>
          )}
          {repairTypes.length === 0 ? null : (
            <Field
              label={tn('repair.condition.repairTypes')}
              value={repairTypes
                .map((type) => pickedRepairTypeLabel(type, draft.grades, options.grades))
                .map((name) =>
                  installsPart(draft) ? tn('repair.warranty.lineNone', { name }) : name,
                )
                .join(', ')}
              testID={`${testID}.repairTypes`}
            />
          )}
          {issues.length === 0 ? null : (
            <Field
              label={tn('repair.condition.issues')}
              value={issues.map((check) => optionLabel('checks', check)).join(', ')}
            />
          )}
          {accessories.length === 0 ? null : (
            <Field
              label={tn('repair.condition.peripherals')}
              value={accessories.map((item) => optionLabel('accessories', item)).join(', ')}
            />
          )}
          {draft.agreedRisks === null || !hasRisks(draft.agreedRisks) ? null : (
            <Field
              label={tn('repair.risks.title')}
              value={risksLines(draft.agreedRisks)}
              below
              testID={`${testID}.risks`}
            />
          )}
        </>,
      )}
      {section(
        'photos',
        <>
          {photoStrip}
          {intakeNeedsVideo(draft, options) && draft.ownershipVideo !== null ? (
            <Field
              label={tn('repair.video.title')}
              value={tn('repair.video.recorded')}
              testID={`${testID}.video`}
            />
          ) : null}
        </>,
      )}
      {section(
        'price',
        <>
          {draft.lines
            .filter((line) => line.description.trim() !== '')
            .map((line, index) => (
              <View key={index} style={[repairStyles.row, styles.reviewLine, styles.topAligned]}>
                <View style={repairStyles.rowText}>
                  <Text style={styles.reviewText}>{line.description}</Text>
                  <Text style={repairStyles.caption}>{tn(PRICE_KIND_KEY[line.kind])}</Text>
                </View>
                <Text style={styles.reviewText}>
                  {formatMoney(signedAmount(line.kind, line.amount))}
                </Text>
              </View>
            ))}
          <CoachedView style={[repairStyles.row, styles.reviewTotal]} testID={`${testID}.toPay`}>
            <Text style={styles.reviewStrong}>{tn('repair.price.total')}</Text>
            <Text style={repairStyles.heading} testID={`${testID}.total`}>
              {formatMoney(intakeTotal(draft.lines))}
            </Text>
          </CoachedView>
          <DownPaymentRows
            total={intakeTotal(draft.lines)}
            balance={intakeBalance(draft)}
            downPayment={intakeDownPayment(draft)}
            testID={testID}
          />
          <Field label={tn('repair.ticket.readyBy')} value={ready} />
        </>,
      )}
    </View>
  );
}

/**
 * When a condition check fits on one line: its three compact state pills plus a short name need
 * about 340 dp of text room, which grows with the system font; the gutters and gaps do not. A
 * 411 dp phone at normal font keeps one line; a 360 dp phone, or a large font, stacks.
 */
const CHECK_ROW_TEXT = 340;
const CHECK_ROW_CHROME = 2 * space.lg + space.md;

const styles = StyleSheet.create({
  // The next field is no part of the list over it.
  afterMatches: { marginTop: space['2xl'] },
  messages: { marginTop: space.xl },
  // The text, not the hit box, lines up with the field above.
  otherPhone: { alignItems: 'flex-start', marginLeft: -space.sm, marginTop: space.xs },
  useRow: { ...type.bodyBold, color: color.primary },
  messagesQuestion: {
    ...type.body,
    fontWeight: '600',
    color: color.text,
    marginBottom: space.sm,
  },
  // A quiet box: a suggestion to read, not a field to fill in.
  hints: {
    marginTop: space.md,
    paddingTop: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surfaceAlt,
    overflow: 'hidden',
  },
  hintBasis: {
    ...type.bodySm,
    color: color.text,
    fontWeight: '600',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  // The list's price under the amount, the way down on its own line under it.
  listed: { marginTop: space.xs, alignItems: 'flex-start' },
  listedNote: { ...type.caption, color: color.textMuted },
  listedBelow: { ...type.caption, color: color.warning },
  compactAmount: { ...type.bodySm, ...numeric, color: color.text, fontWeight: '600' },
  compactActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: space.sm,
    marginHorizontal: -space.sm,
  },
  // A text action sits flush with the field's label above it.
  inlineAction: { flexDirection: 'row', marginTop: space.xs, marginLeft: -space.sm },
  // The divider gets real room on both sides: tight against the pills it read as cramped.
  check: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: space.md,
    paddingVertical: space.md,
  },
  checkStacked: { flexDirection: 'column', alignItems: 'flex-start', rowGap: space.sm },
  checkDivider: { borderTopWidth: border.hairline, borderTopColor: color.border },
  checkLabel: { ...type.bodySm, color: color.text },
  sectionTitle: { ...type.bodyBold, color: color.text },
  videoSection: { marginTop: space.lg, gap: space.sm },
  checkLabelBeside: { flex: 1 },
  suggestions: { marginTop: space.sm },
  fieldLabel: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  partProblem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.xs,
  },
  patternProblem: { ...type.bodySm, color: color.danger },
  bookings: { gap: space.sm, marginTop: space.md },
  patternBlock: { marginTop: space.xl },
  patternHint: { marginBottom: space.sm },
  patternPad: { alignItems: 'center' },
  patternActions: { alignItems: 'center', marginTop: space.xs },
  modelMatch: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: space.md,
    columnGap: space.md,
  },
  modelList: { marginTop: space.sm },
  reviewDevice: { flexDirection: 'row', alignItems: 'center', columnGap: space.md },
  reviewDeviceName: { flexShrink: 1 },
  remove: { alignSelf: 'flex-end', marginTop: space.md },
  total: { marginTop: space.lg },
  toldPrice: { ...type.bodySm, color: color.warning, textAlign: 'right' },
  reviewLine: { marginBottom: space.sm },
  reviewTotal: {
    paddingTop: space.md,
    marginBottom: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  reviewStrong: { ...type.bodyBold, color: color.text },
  topAligned: { alignItems: 'flex-start' },
  reviewText: { ...type.bodySm, color: color.text },
});
