/**
 * WhatsAppNumberScreen: "Nomor WhatsApp", linking the number the store sends from through Dualhook. It
 * asks whose it is, the store's or the owner's own, and says what linking changes, asks for the number, then shows the steps with the two texts
 * Dualhook asks for, then the key, and once linked how the number is. Dualhook's own page needs a PC,
 * so the texts are sent to one.
 */
import { t } from '@bolusi/i18n';
import type { WhatsAppNumber } from '@bolusi/schemas';
import {
  Banner,
  Button,
  Chip,
  ConfirmSheet,
  Fact,
  FactGrid,
  Icon,
  IconChoice,
  LoadingState,
  Text,
  TextButton,
  TextInput,
  color,
  radius,
  size,
  space,
  type,
  type IconName,
} from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { shareText } from '../../screen-kit/screens/open-link.js';
import { tn } from '../i18n.js';
import { useRepairRuntime } from '../runtime.js';
import {
  NUMBER_FAILURE_KEY,
  endingWords,
  phoneKeySteps,
  linkChanges,
  mineHint,
  numberFacts,
  numberOwner,
  numberStatus,
  scanText,
  setupText,
  shownNumber,
  waitText,
  webSteps,
  type LinkChange,
  type NumberKind,
  type NumberStatus,
} from '../whatsapp-number.js';
import { useWhatsAppNumber, type NumberControl } from '../whatsapp-number-hook.js';
import { FlowScreen, Section, repairStyles, type RepairChrome } from './parts.js';

const CHANGE_ICON: Readonly<Record<LinkChange, IconName>> = {
  phone: 'phoneDevice',
  pc: 'computer',
  reads: 'aiFinding',
  sends: 'chat',
};

export function WhatsAppNumberScreen({
  chrome,
  onClose,
  onOpenMessages,
  testID = 'repair.number',
}: {
  readonly chrome: RepairChrome;
  readonly onClose: () => void;
  /** Opens "WhatsApp otomatis", which the linked number sends for. */
  readonly onOpenMessages?: (() => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const control = useWhatsAppNumber(useRepairRuntime().whatsAppNumber);
  const [asking, setAsking] = useState(false);
  const [typing, setTyping] = useState(false);
  const [editing, setEditing] = useState(false);
  const { state } = control;
  const number = state.status === 'ready' ? state.number : null;
  const mayKey = number?.step === 'key' && number.whose !== 'colleague';
  const primary =
    state.status !== 'ready'
      ? null
      : number === null
        ? typing
          ? {
              label: tn('repair.number.begin'),
              ready: control.phoneTyped,
              press: () =>
                void control.begin().then((done) => {
                  if (done) setTyping(false);
                }),
            }
          : control.own !== null
            ? {
                label: tn('repair.number.useHere'),
                ready: true,
                press: () => void control.useOwn(),
              }
            : {
                label: tn('repair.number.next'),
                ready: control.kind !== null,
                press: () => setTyping(true),
              }
        : mayKey
          ? {
              label: tn('repair.number.connect'),
              ready: control.keyTyped,
              press: () => void control.saveKey(),
            }
          : null;
  const ending = number === null ? null : endingWords(number);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.number.title')}
      dirty={mayKey && control.keyTyped}
      onBack={number === null && typing ? () => setTyping(false) : onClose}
      scrollKey={typing ? 'typing' : (number?.step ?? 'begin')}
      primaryLabel={primary?.label}
      onPrimary={primary?.press}
      primaryDisabled={primary?.ready === false}
      busy={control.busy}
      errorCode={null}
      onClearError={() => undefined}
      overlay={
        asking && ending !== null ? (
          <ConfirmSheet
            title={ending.title}
            message={ending.text}
            confirmLabel={ending.action}
            onConfirm={() => {
              setAsking(false);
              void control.unlink();
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setAsking(false)}
            testID={`${testID}.confirm`}
          />
        ) : null
      }
      testID={testID}
    >
      {state.status === 'loading' ? (
        <LoadingState />
      ) : state.status === 'failed' && state.reason === 'notReady' ? (
        // Asking again changes nothing, and the store loses nothing by it.
        <Banner
          variant="info"
          message={`${tn('repair.number.failure.notReady')} ${tn('repair.number.optional')}`}
          testID={`${testID}.notReady`}
        />
      ) : state.status === 'failed' ? (
        <View style={styles.group}>
          <Banner
            variant="warning"
            message={`${tn('repair.number.loadFailed')} ${tn(NUMBER_FAILURE_KEY[state.reason])}`}
            testID={`${testID}.failed`}
          />
          <Button
            label={tn('repair.number.retry')}
            variant="secondary"
            onPress={control.reload}
            testID={`${testID}.reload`}
          />
        </View>
      ) : number === null ? (
        typing ? (
          <PhoneField control={control} kind={control.kind} testID={testID} />
        ) : (
          <Begin control={control} testID={testID} />
        )
      ) : (
        <>
          <Heading
            number={number}
            onEdit={
              number.step === 'address' && number.whose !== 'colleague' && !editing
                ? () => {
                    control.setPhone('');
                    setEditing(true);
                  }
                : undefined
            }
          />
          {control.failure.page === null ? null : (
            <Banner
              variant="danger"
              message={tn(NUMBER_FAILURE_KEY[control.failure.page])}
              testID={`${testID}.pageFailed`}
            />
          )}
          {number.whose === 'colleague' ? (
            <Colleague number={number} testID={testID} />
          ) : number.step === 'address' ? (
            <Address
              control={control}
              number={number}
              editing={editing}
              onEdited={() => setEditing(false)}
              testID={testID}
            />
          ) : number.step === 'key' ? (
            <Section title={tn('repair.number.key')} testID={`${testID}.key`}>
              <View style={styles.group}>
                <Chip icon="success" tone="success" label={tn('repair.number.arrived')} />
                <View style={styles.list}>
                  {phoneKeySteps().map((step, at) => (
                    <Step key={step} at={at + 1} title={step} plain />
                  ))}
                </View>
                <KeyField control={control} testID={testID} />
              </View>
            </Section>
          ) : (
            <Linked
              control={control}
              number={number}
              onOpenMessages={onOpenMessages}
              testID={testID}
            />
          )}
          <View style={styles.end}>
            <TextButton
              label={ending!.action}
              tone="danger"
              disabled={control.busy}
              onPress={() => setAsking(true)}
              testID={`${testID}.unlink`}
            />
          </View>
        </>
      )}
    </FlowScreen>
  );
}

interface PartProps {
  readonly control: NumberControl;
  readonly testID: string;
}

/** Whose number it is, then what linking that one takes and changes. */
function Begin({ control, testID }: PartProps): React.JSX.Element {
  const { kind, own } = control;
  return (
    <View>
      <View style={styles.begin}>
        {control.failure.page === null ? null : (
          <Banner
            variant="danger"
            message={tn(NUMBER_FAILURE_KEY[control.failure.page])}
            testID={`${testID}.pageFailed`}
          />
        )}
        <IconChoice
          label={tn('repair.number.whose')}
          value={kind}
          onChange={control.setKind}
          options={[
            {
              value: 'store',
              icon: 'store',
              label: tn('repair.number.whoseStore'),
              hint: tn('repair.number.whoseStoreHint'),
            },
            {
              value: 'mine',
              icon: 'customer',
              label: tn('repair.number.whoseMine'),
              hint: mineHint(control.state.status === 'ready' ? control.state.own : null),
            },
          ]}
          testID={`${testID}.whose`}
        />
        {own !== null ? null : (
          <Text style={repairStyles.muted} testID={`${testID}.optional`}>
            {tn('repair.number.optional')}
          </Text>
        )}
      </View>
      {own !== null ? (
        <Section title={tn('repair.number.ownLinked')} testID={`${testID}.own`}>
          <FactGrid>
            {own.stores.length === 0 ? null : (
              <Fact label={tn('repair.number.alsoFor')} value={own.stores.join(', ')} wide />
            )}
          </FactGrid>
        </Section>
      ) : kind !== null ? (
        <>
          <Section title={tn('repair.number.before')} testID={`${testID}.before`}>
            <View style={styles.group}>
              <Text style={styles.sentence}>{tn('repair.number.beforeApp')}</Text>
              <Text style={repairStyles.muted}>{tn('repair.number.beforeMove')}</Text>
            </View>
          </Section>
          <Changes kind={kind} testID={testID} />
        </>
      ) : null}
    </View>
  );
}

function Changes({
  kind,
  testID,
}: {
  readonly kind: NumberKind;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Section title={tn('repair.number.changes')} testID={`${testID}.changes`}>
      <View style={styles.list}>
        {linkChanges(kind).map(({ key, title, text }) => (
          <View key={key} style={styles.row}>
            <Icon name={CHANGE_ICON[key]} size={size.iconInline} color={color.textMuted} />
            <View style={styles.words}>
              <Text style={styles.stepTitle}>{title}</Text>
              <Text style={repairStyles.muted}>{text}</Text>
            </View>
          </View>
        ))}
      </View>
    </Section>
  );
}

/** Another owner's own WhatsApp: only its person looks after it. */
function Colleague({
  number,
  testID,
}: {
  readonly number: WhatsAppNumber;
  readonly testID: string;
}): React.JSX.Element {
  const name = number.personName ?? '';
  return (
    <View style={styles.linked}>
      {number.step !== 'linked' ? (
        <Text style={repairStyles.muted}>{tn('repair.number.colleagueLinking', { name })}</Text>
      ) : number.healthy ? null : (
        <Banner
          variant="danger"
          message={tn('repair.number.colleagueBroken', { name })}
          testID={`${testID}.broken`}
        />
      )}
      <Facts number={number} />
    </View>
  );
}

function Facts({
  number,
  onOpenMessages,
}: {
  readonly number: WhatsAppNumber;
  readonly onOpenMessages?: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <FactGrid>
      {numberFacts(number).map(({ key, label, value }) => (
        <Fact
          key={key}
          label={label}
          value={value}
          wide
          opens={
            key !== 'sends' || onOpenMessages === undefined
              ? undefined
              : { label: value, onPress: onOpenMessages, testID: 'repair.number.messages' }
          }
        />
      ))}
    </FactGrid>
  );
}

function PhoneField({
  control,
  kind,
  testID,
}: PartProps & { readonly kind: NumberKind | null }): React.JSX.Element {
  const { phone } = control.failure;
  return (
    <TextInput
      label={tn(kind === 'mine' ? 'repair.number.myPhone' : 'repair.number.phone')}
      placeholder={tn('repair.number.example')}
      value={control.phone}
      onChangeText={control.setPhone}
      keyboardType="phone-pad"
      errorMessage={phone === null ? undefined : tn(NUMBER_FAILURE_KEY[phone])}
      testID={`${testID}.phone`}
    />
  );
}

function KeyField({ control, testID }: PartProps): React.JSX.Element {
  return (
    <TextInput
      label={tn('repair.number.keyField')}
      value={control.apiKey}
      onChangeText={control.setApiKey}
      secureTextEntry
      revealLabels={{ show: tn('repair.number.showKey'), hide: tn('repair.number.hideKey') }}
      autoCorrect={false}
      autoCapitalize="none"
      errorMessage={
        control.failure.key === null ? undefined : tn(NUMBER_FAILURE_KEY[control.failure.key])
      }
      testID={`${testID}.apiKey`}
    />
  );
}

function Step({
  at,
  title,
  text,
  plain = false,
  children,
}: {
  readonly at: number;
  readonly title: string;
  readonly text?: string | undefined;
  /** The title is the whole step, read as a sentence. */
  readonly plain?: boolean;
  readonly children?: ReactNode;
}): React.JSX.Element {
  return (
    <View style={styles.row}>
      <View style={styles.at}>
        <Text style={styles.atText}>{String(at)}</Text>
      </View>
      <View style={styles.words}>
        <Text style={plain ? styles.sentence : styles.stepTitle}>{title}</Text>
        {text === undefined ? null : <Text style={repairStyles.muted}>{text}</Text>}
        {children}
      </View>
    </View>
  );
}

const STATUS: Readonly<
  Record<NumberStatus, { readonly icon: IconName; readonly tone: 'neutral' | 'success' | 'danger' }>
> = {
  notLinked: { icon: 'pending', tone: 'neutral' },
  linked: { icon: 'success', tone: 'success' },
  broken: { icon: 'error', tone: 'danger' },
};

/** The number and how it is, at the top. */
function Heading({
  number,
  onEdit,
}: {
  readonly number: WhatsAppNumber;
  readonly onEdit: (() => void) | undefined;
}): React.JSX.Element {
  const status = numberStatus(number);
  const owner = numberOwner(number);
  return (
    <View>
      <View style={styles.heading}>
        <Text style={styles.number}>{shownNumber(number.phoneNumber)}</Text>
        <View style={styles.status}>
          <View>
            <Chip label={tn(`repair.number.${status}`)} {...STATUS[status]} />
          </View>
          {onEdit === undefined ? null : (
            <TextButton
              label={tn('repair.number.edit')}
              onPress={onEdit}
              edge="end"
              testID="repair.number.edit"
            />
          )}
        </View>
      </View>
      {owner === null ? null : <Text style={repairStyles.muted}>{owner}</Text>}
    </View>
  );
}

function Address({
  control,
  number,
  editing,
  onEdited,
  testID,
}: PartProps & {
  readonly number: WhatsAppNumber;
  readonly editing: boolean;
  readonly onEdited: () => void;
}): React.JSX.Element {
  const { setup, otherNumber } = number;
  return (
    <>
      {editing ? (
        <View style={styles.group}>
          <PhoneField
            control={control}
            kind={number.whose === 'mine' ? 'mine' : 'store'}
            testID={testID}
          />
          <Button
            label={tn('repair.number.saveEdit')}
            variant="secondary"
            disabled={!control.phoneTyped || control.busy}
            onPress={() =>
              void control.begin().then((done) => {
                if (done) onEdited();
              })
            }
            testID={`${testID}.saveEdit`}
          />
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onPress={() => {
              control.setPhone('');
              onEdited();
            }}
            testID={`${testID}.keepNumber`}
          />
        </View>
      ) : null}
      <Section
        title={tn('repair.number.steps')}
        note={tn('repair.number.stepsNote')}
        testID={`${testID}.steps`}
      >
        <View style={styles.list}>
          <Step
            at={1}
            title={tn('repair.number.step.open')}
            text={tn('repair.number.step.openText')}
          />
          <Step
            at={2}
            title={tn('repair.number.step.send')}
            text={tn('repair.number.step.sendText')}
          >
            <View style={styles.sends}>
              <Button
                label={tn(setup === null ? 'repair.number.showSetup' : 'repair.number.sendSetup')}
                variant="secondary"
                disabled={control.busy}
                onPress={() =>
                  setup === null
                    ? void control.showSetup()
                    : void shareText(setupText(setup)).catch(() => undefined)
                }
                testID={`${testID}.setup`}
              />
            </View>
          </Step>
          <Step at={3} title={tn('repair.number.step.scan')} text={scanText(number)} />
          <Step
            at={4}
            title={tn('repair.number.step.wait')}
            text={otherNumber === null ? waitText(number) : undefined}
          >
            {otherNumber !== null ? (
              <Other control={control} number={number} other={otherNumber} testID={testID} />
            ) : control.lost ? (
              <Text style={repairStyles.muted} testID={`${testID}.lost`}>
                {tn('repair.number.lost')}
              </Text>
            ) : (
              <View style={styles.waiting} testID={`${testID}.waiting`}>
                <ActivityIndicator size="small" color={color.primary} />
                <Text style={repairStyles.muted}>{tn('repair.number.waiting')}</Text>
              </View>
            )}
          </Step>
        </View>
      </Section>
    </>
  );
}

/** Another number was linked at Dualhook: both numbers, and taking that one instead. */
function Other({
  control,
  number,
  other,
  testID,
}: PartProps & { readonly number: WhatsAppNumber; readonly other: string }): React.JSX.Element {
  return (
    <View style={styles.group}>
      <Banner variant="warning" message={tn('repair.number.other')} testID={`${testID}.other`} />
      <FactGrid>
        <Fact label={tn('repair.number.typed')} value={shownNumber(number.phoneNumber)} wide />
        <Fact label={tn('repair.number.heard')} value={shownNumber(other)} wide />
      </FactGrid>
      <Button
        label={tn('repair.number.useOther', { phone: shownNumber(other) })}
        variant="secondary"
        disabled={control.busy}
        onPress={() => void control.useOther()}
        testID={`${testID}.useOther`}
      />
    </View>
  );
}

/** Opening WhatsApp on the PC again, which linking signed out. */
function Web({ testID }: { readonly testID: string }): React.JSX.Element {
  return (
    <Section
      title={tn('repair.number.web')}
      note={tn('repair.number.webText')}
      testID={`${testID}.web`}
    >
      <View style={styles.list}>
        {webSteps().map((step, at) => (
          <Step key={step} at={at + 1} title={step} plain />
        ))}
      </View>
    </Section>
  );
}

function Linked({
  control,
  number,
  onOpenMessages,
  testID,
}: PartProps & {
  readonly number: WhatsAppNumber;
  readonly onOpenMessages: (() => void) | undefined;
}): React.JSX.Element {
  const [replacing, setReplacing] = useState(false);
  return (
    <View style={styles.linked}>
      {number.healthy ? null : (
        <Banner
          variant="danger"
          message={tn('repair.number.brokenText')}
          testID={`${testID}.broken`}
        />
      )}
      <Facts number={number} onOpenMessages={onOpenMessages} />
      {replacing ? (
        <>
          <KeyField control={control} testID={testID} />
          <Button
            label={tn('repair.number.saveKey')}
            variant="secondary"
            disabled={!control.keyTyped || control.busy}
            onPress={() =>
              void control.saveKey().then((done) => {
                if (done) setReplacing(false);
              })
            }
            testID={`${testID}.saveKey`}
          />
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onPress={() => {
              control.setApiKey('');
              setReplacing(false);
            }}
            testID={`${testID}.keepKey`}
          />
        </>
      ) : (
        <View style={styles.start}>
          <TextButton
            label={tn('repair.number.replaceKey')}
            onPress={() => setReplacing(true)}
            testID={`${testID}.replaceKey`}
          />
        </View>
      )}
      <Web testID={testID} />
    </View>
  );
}

const AT = 28;

const styles = StyleSheet.create({
  group: { gap: space.md },
  linked: { gap: space.lg, paddingTop: space.lg },
  sends: { paddingTop: space.sm },
  begin: { gap: space.lg },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  // Apart from the steps, so it is not taken for one of them.
  end: { alignItems: 'center', paddingTop: space.xl },
  list: { gap: space.lg },
  row: { flexDirection: 'row', gap: space.md },
  words: { flex: 1, gap: space.xs },
  stepTitle: { ...type.bodyBold, color: color.text },
  sentence: { ...type.body, color: color.text },
  at: {
    minWidth: AT,
    minHeight: AT,
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
  },
  atText: { ...type.bodySm, color: color.primary },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.md,
    rowGap: space.sm,
  },
  number: { ...type.title, color: color.text },
  // The text, not the hit box, lines up with the text above.
  start: { alignItems: 'flex-start', marginLeft: -space.sm },
});
