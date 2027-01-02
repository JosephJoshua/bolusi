// "Nomor WhatsApp" on the PC, the phone's WhatsAppNumberScreen over the same `useWhatsAppNumber`:
// whose number it is and what linking changes, the steps at Dualhook with the two texts to copy there,
// the key, and how the linked number is.
import { t } from '@bolusi/i18n';
import type { WhatsAppNumber } from '@bolusi/schemas';
import {
  ActionRow,
  Banner,
  Button,
  Card,
  Chip,
  ConfirmDialog,
  Fact,
  FactGrid,
  IconChoice,
  SecretField,
  Section,
  SettingsPanel,
  Skeleton,
  Spinner,
  TextField,
} from '@bolusi/ui-web';
import {
  Bot,
  CircleCheck,
  CircleDashed,
  Copy,
  ExternalLink,
  MessageCircle,
  Monitor,
  OctagonX,
  Smartphone,
  Store,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { openLink } from '../../screen-kit/desktop/open-link.js';
import { tn } from '../i18n.js';
import { useRepairRuntime } from '../runtime.js';
import {
  DUALHOOK_SITE,
  NUMBER_FAILURE_KEY,
  endingWords,
  keySteps,
  linkChanges,
  mineHint,
  numberFacts,
  numberOwner,
  numberStatus,
  scanText,
  shownNumber,
  waitText,
  webSteps,
  type LinkChange,
  type NumberKind,
  type NumberStatus,
} from '../whatsapp-number.js';
import { useWhatsAppNumber, type NumberControl } from '../whatsapp-number-hook.js';
import { FormFooter } from './Settings.js';

const TEST_ID = 'repair.desk.number';

export function WhatsAppNumberSettings({
  onOpenMessages,
}: {
  /** Opens "WhatsApp otomatis", which the linked number sends for. */
  readonly onOpenMessages?: (() => void) | undefined;
} = {}): React.JSX.Element {
  const control = useWhatsAppNumber(useRepairRuntime().whatsAppNumber);
  const { state } = control;
  return (
    <SettingsPanel
      title={tn('repair.number.title')}
      lead={tn('repair.number.lead')}
      testId={TEST_ID}
    >
      {control.failure.page === null ? null : (
        <Banner tone="danger" message={tn(NUMBER_FAILURE_KEY[control.failure.page])} />
      )}
      {state.status === 'loading' ? (
        <Skeleton className="h-40" />
      ) : state.status === 'failed' && state.reason === 'notReady' ? (
        // Asking again changes nothing, and the store loses nothing by it.
        <div data-testid={`${TEST_ID}.notReady`}>
          <Banner
            tone="info"
            message={`${tn('repair.number.failure.notReady')} ${tn('repair.number.optional')}`}
          />
        </div>
      ) : state.status === 'failed' ? (
        <Card testId={`${TEST_ID}.failed`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body text-text-muted">
              {`${tn('repair.number.loadFailed')} ${tn(NUMBER_FAILURE_KEY[state.reason])}`}
            </p>
            <Button
              label={tn('repair.number.retry')}
              variant="secondary"
              size="sm"
              onClick={control.reload}
              data-testid={`${TEST_ID}.reload`}
            />
          </div>
        </Card>
      ) : state.number === null ? (
        <Begin control={control} />
      ) : state.number.whose === 'colleague' ? (
        <Colleague control={control} number={state.number} />
      ) : state.number.step === 'linked' ? (
        <Linked control={control} number={state.number} onOpenMessages={onOpenMessages} />
      ) : (
        <Linking control={control} number={state.number} />
      )}
    </SettingsPanel>
  );
}

const CHANGE_ICON: Readonly<Record<LinkChange, LucideIcon>> = {
  phone: Smartphone,
  pc: Monitor,
  reads: Bot,
  sends: MessageCircle,
};

/** Whose number it is, then what linking that one takes and changes, and the number. */
function Begin({ control }: { readonly control: NumberControl }): React.JSX.Element {
  const { kind, own } = control;
  const [typing, setTyping] = useState(false);
  if (typing && kind !== null) {
    return (
      <Card>
        <form
          className="flex flex-col items-start gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void control.begin();
          }}
        >
          <PhoneField control={control} kind={kind} />
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="primary"
              label={tn('repair.number.begin')}
              disabled={!control.phoneTyped}
              busy={control.busy}
              data-testid={`${TEST_ID}.begin`}
            />
            <Button variant="text" label={t('core.action.back')} onClick={() => setTyping(false)} />
          </div>
        </form>
      </Card>
    );
  }
  return (
    <div className="flex flex-1 flex-col gap-6">
      <Card>
        <div className="flex flex-col gap-4">
          <IconChoice
            label={tn('repair.number.whose')}
            value={kind}
            onChange={control.setKind}
            options={[
              {
                value: 'store',
                icon: Store,
                label: tn('repair.number.whoseStore'),
                hint: tn('repair.number.whoseStoreHint'),
              },
              {
                value: 'mine',
                icon: UserRound,
                label: tn('repair.number.whoseMine'),
                hint: mineHint(control.state.status === 'ready' ? control.state.own : null),
              },
            ]}
            testId={`${TEST_ID}.whose`}
          />
          {own !== null ? (
            <div
              className="flex flex-wrap items-center justify-between gap-3"
              data-testid={`${TEST_ID}.own`}
            >
              {own.stores.length === 0 ? null : (
                <Fact label={tn('repair.number.alsoFor')} value={own.stores.join(', ')} />
              )}
              <Button
                variant="primary"
                label={tn('repair.number.useHere')}
                busy={control.busy}
                onClick={() => void control.useOwn()}
                data-testid={`${TEST_ID}.useOwn`}
              />
            </div>
          ) : (
            <p className="text-body text-text-muted" data-testid={`${TEST_ID}.optional`}>
              {tn('repair.number.optional')}
            </p>
          )}
        </div>
      </Card>
      {own === null && kind !== null ? (
        <>
          <Card>
            <Section title={tn('repair.number.before')} testId={`${TEST_ID}.before`}>
              <div className="flex flex-col gap-1">
                <p className="text-body text-text">{tn('repair.number.beforeApp')}</p>
                <p className="text-body text-text-muted">{tn('repair.number.beforeMove')}</p>
              </div>
            </Section>
          </Card>
          <Card>
            <Section title={tn('repair.number.changes')} testId={`${TEST_ID}.changes`}>
              <ul className="flex flex-col gap-4">
                {linkChanges(kind).map(({ key, title, text }) => {
                  const Icon = CHANGE_ICON[key];
                  return (
                    <li key={key} className="flex gap-3">
                      <Icon className="mt-0.5 size-5 shrink-0 text-text-muted" aria-hidden />
                      <div className="flex flex-col gap-0.5">
                        <p className="text-body font-semibold text-text">{title}</p>
                        <p className="text-body text-text-muted">{text}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Section>
          </Card>
          <FormFooter>
            <ActionRow>
              <Button
                variant="primary"
                label={tn('repair.number.next')}
                onClick={() => setTyping(true)}
                data-testid={`${TEST_ID}.next`}
              />
            </ActionRow>
          </FormFooter>
        </>
      ) : null}
    </div>
  );
}

/** Another owner's own WhatsApp: only its person looks after it. */
function Colleague({ control, number }: NumberProps): React.JSX.Element {
  const name = number.personName ?? '';
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-col gap-4">
          <Heading number={number} />
          {number.step !== 'linked' ? (
            <p className="text-body text-text-muted">
              {tn('repair.number.colleagueLinking', { name })}
            </p>
          ) : number.healthy ? null : (
            <Banner tone="danger" message={tn('repair.number.colleagueBroken', { name })} />
          )}
          <Facts number={number} />
        </div>
      </Card>
      <End control={control} number={number} />
    </div>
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
          value={
            key !== 'sends' || onOpenMessages === undefined ? (
              value
            ) : (
              <button
                type="button"
                onClick={onOpenMessages}
                className="cursor-pointer rounded-xs text-left text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                data-testid={`${TEST_ID}.messages`}
              >
                {value}
              </button>
            )
          }
        />
      ))}
    </FactGrid>
  );
}

interface NumberProps {
  readonly control: NumberControl;
  readonly number: WhatsAppNumber;
}

/** Opening WhatsApp on the PC again, which linking signed out. */
function Web(): React.JSX.Element {
  return (
    <Card>
      <Section
        title={tn('repair.number.web')}
        note={tn('repair.number.webText')}
        testId={`${TEST_ID}.web`}
      >
        <Steps>
          {webSteps().map((step, at) => (
            <Step key={step} at={at + 1} title={step} plain />
          ))}
        </Steps>
      </Section>
    </Card>
  );
}

function PhoneField({
  control,
  kind,
}: {
  readonly control: NumberControl;
  readonly kind: NumberKind;
}): React.JSX.Element {
  return (
    <TextField
      className="w-full max-w-xs"
      label={tn(kind === 'mine' ? 'repair.number.myPhone' : 'repair.number.phone')}
      inputMode="tel"
      autoComplete="off"
      placeholder={tn('repair.number.example')}
      value={control.phone}
      onChange={(event) => control.setPhone(event.target.value)}
      error={
        control.failure.phone === null ? undefined : tn(NUMBER_FAILURE_KEY[control.failure.phone])
      }
      data-testid={`${TEST_ID}.phone`}
    />
  );
}

function Steps({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return <ol className="flex flex-col gap-5">{children}</ol>;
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
    <li className="flex gap-3">
      <span
        className="tabular flex size-6 shrink-0 items-center justify-center rounded-full bg-info-bg text-small font-semibold text-primary"
        aria-hidden
      >
        {at}
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <div className="flex flex-col gap-0.5">
          <p className={`text-body text-text ${plain ? '' : 'font-semibold'}`}>{title}</p>
          {text === undefined ? null : <p className="text-body text-text-muted">{text}</p>}
        </div>
        {children}
      </div>
    </li>
  );
}

const STATUS: Readonly<
  Record<
    NumberStatus,
    { readonly icon: LucideIcon; readonly tone: 'neutral' | 'success' | 'danger' }
  >
> = {
  notLinked: { icon: CircleDashed, tone: 'neutral' },
  linked: { icon: CircleCheck, tone: 'success' },
  broken: { icon: OctagonX, tone: 'danger' },
};

/** The number and how it is, at the top of its page. */
function Heading({ number }: { readonly number: WhatsAppNumber }): React.JSX.Element {
  const status = numberStatus(number);
  const owner = numberOwner(number);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="tabular text-title font-semibold text-text">
          {shownNumber(number.phoneNumber)}
        </p>
        <Chip label={tn(`repair.number.${status}`)} {...STATUS[status]} />
      </div>
      {owner === null ? null : <p className="text-body text-text-muted">{owner}</p>}
    </div>
  );
}

function Linking({ control, number }: NumberProps): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  const { otherNumber, setup, step } = number;
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Heading number={number} />
            {step === 'address' && !editing ? (
              <Button
                label={tn('repair.number.edit')}
                // Its text, not its hit box, on the card's edge: at the end, or under the number.
                className="-mx-2"
                variant="text"
                size="sm"
                onClick={() => {
                  control.setPhone('');
                  setEditing(true);
                }}
                data-testid={`${TEST_ID}.edit`}
              />
            ) : null}
          </div>
          {editing && step === 'address' ? (
            <form
              className="flex flex-col items-start gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void control.begin().then((done) => {
                  if (done) setEditing(false);
                });
              }}
            >
              <PhoneField control={control} kind={number.whose === 'mine' ? 'mine' : 'store'} />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  size="sm"
                  label={tn('repair.number.saveEdit')}
                  disabled={!control.phoneTyped}
                  busy={control.busy}
                  data-testid={`${TEST_ID}.saveEdit`}
                />
                <Button
                  size="sm"
                  variant="text"
                  label={t('core.action.back')}
                  onClick={() => {
                    control.setPhone('');
                    setEditing(false);
                  }}
                />
              </div>
            </form>
          ) : null}
        </div>
      </Card>
      {step === 'address' ? (
        <Card>
          <Section
            title={tn('repair.number.steps')}
            note={tn('repair.number.stepsNote')}
            testId={`${TEST_ID}.steps`}
          >
            <Steps>
              <Step
                at={1}
                title={tn('repair.number.step.open')}
                text={tn('repair.number.step.openText')}
              >
                <Button
                  label={tn('repair.number.openDualhook')}
                  icon={ExternalLink}
                  variant="secondary"
                  size="sm"
                  onClick={() => openLink(DUALHOOK_SITE)}
                  data-testid={`${TEST_ID}.open`}
                />
              </Step>
              <Step
                at={2}
                title={tn('repair.number.step.copy')}
                text={tn('repair.number.step.copyText')}
              >
                {setup === null ? (
                  <Button
                    label={tn('repair.number.showSetup')}
                    variant="secondary"
                    size="sm"
                    busy={control.busy}
                    onClick={() => void control.showSetup()}
                    data-testid={`${TEST_ID}.showSetup`}
                  />
                ) : (
                  <div className="flex w-full flex-col gap-3">
                    <Copied
                      label={tn('repair.number.address')}
                      text={setup.address}
                      testId={`${TEST_ID}.address`}
                    />
                    <Copied
                      label={tn('repair.number.token')}
                      text={setup.verifyToken}
                      testId={`${TEST_ID}.token`}
                    />
                  </div>
                )}
              </Step>
              <Step at={3} title={tn('repair.number.step.scan')} text={scanText(number)} />
              <Step
                at={4}
                title={tn('repair.number.step.wait')}
                text={otherNumber === null ? waitText(number) : undefined}
              >
                {otherNumber !== null ? (
                  <div className="flex w-full flex-col gap-3" data-testid={`${TEST_ID}.other`}>
                    <Banner tone="warning" message={tn('repair.number.other')} />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <FactGrid>
                        <Fact
                          label={tn('repair.number.typed')}
                          value={shownNumber(number.phoneNumber)}
                        />
                        <Fact label={tn('repair.number.heard')} value={shownNumber(otherNumber)} />
                      </FactGrid>
                      <Button
                        size="sm"
                        label={tn('repair.number.useOther', { phone: shownNumber(otherNumber) })}
                        busy={control.busy}
                        onClick={() => void control.useOther()}
                        data-testid={`${TEST_ID}.useOther`}
                      />
                    </div>
                  </div>
                ) : control.lost ? (
                  <p className="text-body text-text-muted" role="status">
                    {tn('repair.number.lost')}
                  </p>
                ) : (
                  <p
                    className="flex items-center gap-2 text-body text-text-muted"
                    role="status"
                    data-testid={`${TEST_ID}.waiting`}
                  >
                    <Spinner />
                    {tn('repair.number.waiting')}
                  </p>
                )}
              </Step>
            </Steps>
          </Section>
        </Card>
      ) : (
        <Card>
          <Section title={tn('repair.number.key')} testId={`${TEST_ID}.key`}>
            <div className="flex flex-col items-start gap-4">
              <Chip icon={CircleCheck} tone="success" label={tn('repair.number.arrived')} />
              <Steps>
                <Step at={1} title={tn('repair.number.keyStep.open')} plain>
                  <Button
                    label={tn('repair.number.openDualhook')}
                    icon={ExternalLink}
                    variant="secondary"
                    size="sm"
                    onClick={() => openLink(DUALHOOK_SITE)}
                  />
                </Step>
                {keySteps().map((step, at) => (
                  <Step key={step} at={at + 2} title={step} plain />
                ))}
              </Steps>
              <KeyForm control={control} label={tn('repair.number.connect')} />
            </div>
          </Section>
        </Card>
      )}
      <End control={control} number={number} />
    </div>
  );
}

/** A text to paste at Dualhook, whole, with its button to copy it. */
function Copied({
  label,
  text,
  testId,
}: {
  readonly label: string;
  readonly text: string;
  readonly testId: string;
}): React.JSX.Element {
  const [said, setSaid] = useState<'copied' | 'copyFailed' | null>(null);
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <p className="text-small text-text-muted">{label}</p>
      <div className="flex items-start gap-3">
        <code className="min-w-0 flex-1 rounded-md bg-surface-alt px-3 py-2 font-mono text-small break-all text-text select-text">
          {text}
        </code>
        <Button
          label={tn(said === 'copied' ? 'repair.number.copied' : 'repair.number.copy')}
          icon={said === 'copied' ? CircleCheck : Copy}
          variant="secondary"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(text).then(
              () => setSaid('copied'),
              () => setSaid('copyFailed'),
            );
          }}
          data-testid={`${testId}.copy`}
        />
      </div>
      {said === 'copyFailed' ? (
        <p className="text-small text-danger" role="alert">
          {tn('repair.number.copyFailed')}
        </p>
      ) : null}
    </div>
  );
}

function KeyForm({
  control,
  label,
  onSaved,
  onBack,
}: {
  readonly control: NumberControl;
  readonly label: string;
  readonly onSaved?: () => void;
  readonly onBack?: () => void;
}): React.JSX.Element {
  return (
    <form
      className="flex w-full flex-col items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void control.saveKey().then((done) => {
          if (done) onSaved?.();
        });
      }}
    >
      <SecretField
        className="w-full max-w-md"
        label={tn('repair.number.keyField')}
        showLabel={tn('repair.number.showKey')}
        hideLabel={tn('repair.number.hideKey')}
        value={control.apiKey}
        onChange={(event) => control.setApiKey(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        error={
          control.failure.key === null ? undefined : tn(NUMBER_FAILURE_KEY[control.failure.key])
        }
        data-testid={`${TEST_ID}.apiKey`}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          label={label}
          disabled={!control.keyTyped}
          busy={control.busy}
          data-testid={`${TEST_ID}.saveKey`}
        />
        {onBack === undefined ? null : (
          <Button variant="text" label={t('core.action.back')} onClick={onBack} />
        )}
      </div>
    </form>
  );
}

function Linked({
  control,
  number,
  onOpenMessages,
}: NumberProps & { readonly onOpenMessages: (() => void) | undefined }): React.JSX.Element {
  const [replacing, setReplacing] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-col gap-4">
          <Heading number={number} />
          {number.healthy ? null : (
            <Banner
              tone="danger"
              message={tn('repair.number.brokenText')}
              action={
                <Button
                  label={tn('repair.number.openDualhook')}
                  icon={ExternalLink}
                  variant="secondary"
                  size="sm"
                  onClick={() => openLink(DUALHOOK_SITE)}
                  data-testid={`${TEST_ID}.fix`}
                />
              }
            />
          )}
          <Facts number={number} onOpenMessages={onOpenMessages} />
          {replacing ? (
            <KeyForm
              control={control}
              label={tn('repair.number.saveKey')}
              onSaved={() => setReplacing(false)}
              onBack={() => {
                control.setApiKey('');
                setReplacing(false);
              }}
            />
          ) : (
            <div>
              <Button
                label={tn('repair.number.replaceKey')}
                edge="start"
                variant="text"
                size="sm"
                onClick={() => setReplacing(true)}
                data-testid={`${TEST_ID}.replaceKey`}
              />
            </div>
          )}
        </div>
      </Card>
      <Web />
      <End control={control} number={number} />
    </div>
  );
}

/** Ending the link, giving up on making it, or leaving it to the other stores; asks first. */
function End({ control, number }: NumberProps): React.JSX.Element {
  const [asking, setAsking] = useState(false);
  const { action, title, text } = endingWords(number);
  return (
    // The words, not the hit box, line up with the cards.
    <div className="-ml-2">
      <Button
        label={action}
        variant="dangerText"
        size="sm"
        disabled={control.busy}
        onClick={() => setAsking(true)}
        data-testid={`${TEST_ID}.unlink`}
      />
      <ConfirmDialog
        open={asking}
        title={title}
        message={text}
        confirmLabel={action}
        cancelLabel={t('core.action.back')}
        closeLabel={tn('repair.number.close')}
        destructive
        onConfirm={() => {
          setAsking(false);
          void control.unlink();
        }}
        onCancel={() => setAsking(false)}
        testId={`${TEST_ID}.confirm`}
      />
    </div>
  );
}
