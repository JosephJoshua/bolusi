// The chat's dialogs on the PC: who to write to (one person, a new group, more people for a
// group), who is in a group, and what a message said before it was changed.
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  faceOf,
  groupAllows,
  memberRows,
  memberSteps,
  peerOf,
  namesOf,
  pickPeople,
  runsGroup,
  type ChatMemberRow,
  type ChatMemberStep,
  type ChatPick,
} from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { taskDueChoice, taskList, type ChatTaskRow } from '@bolusi/device/models/chat/tasks';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import {
  conversationSubtitle,
  conversationTitle,
  drawnText,
  chosenTitles,
  forwardTargets,
  type ChatReaders,
  type ChatNames,
} from '@bolusi/device/models/chat/words';
import { formatDayTime, t } from '@bolusi/i18n';
import { useStaffChatPicker, type StaffChatTaskForm } from '@bolusi/modules/screen-kit';
import {
  CHAT_FORWARD_MAX,
  CHAT_GROUP_MEMBERS_MAX,
  CHAT_TITLE_MAX,
  type ChatConversation,
} from '@bolusi/schemas';
import {
  Avatar,
  Button,
  Chip,
  ConfirmDialog,
  Dialog,
  Fact,
  FactGrid,
  IconButton,
  Menu,
  OverflowText,
  SearchField,
  Spinner,
  StatePanel,
  TextField,
  Segmented,
  Switch,
  Tooltip,
} from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  Check,
  ChevronRight,
  Circle,
  CircleCheck,
  ClipboardCheck,
  Clock,
  EllipsisVertical,
  Forward,
  Images,
  LogOut,
  Pencil,
  ShieldCheck,
  ShieldOff,
  UserMinus,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { ChatFaceMark, Tick } from './parts.js';

const TEST_ID = 'desktop.chat';
const NOBODY: ReadonlySet<string> = new Set();

export type PeopleStep =
  /** One person, opened at once; "Grup baru" leads the list. */
  | { readonly kind: 'pick' }
  /** A name and at least one person. */
  | { readonly kind: 'group' }
  /** More people for a group that exists; its present members are left out. */
  | { readonly kind: 'add'; readonly conversationId: string };

function PersonRow({
  pick,
  checked,
  onPress,
}: {
  readonly pick: ChatPick;
  /** Set where several are chosen: the row is a tick box. */
  readonly checked?: boolean | undefined;
  readonly onPress: () => void;
}): React.JSX.Element {
  return (
    <li>
      <button
        type="button"
        role={checked === undefined ? undefined : 'checkbox'}
        aria-checked={checked}
        onClick={onPress}
        data-testid={`${TEST_ID}.person.${pick.userId}`}
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Avatar userId={pick.userId} name={pick.name} size={32} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-body font-semibold break-words text-text">{pick.name}</span>
          {pick.stores === '' && pick.about === null ? null : (
            <span className="text-small break-words text-text-muted">
              {pick.about ?? pick.stores}
            </span>
          )}
        </span>
        {checked === undefined ? null : <TickBox checked={checked} />}
      </button>
    </li>
  );
}

export function TickBox({ checked }: { readonly checked: boolean }): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={clsx(
        'flex size-5 shrink-0 items-center justify-center rounded-sm border',
        checked ? 'border-primary bg-primary text-white' : 'border-text-muted bg-surface',
      )}
    >
      {checked ? <Check size={14} /> : null}
    </span>
  );
}

/** Sending a message on: up to five conversations are chosen, found by name. */
export function ForwardDialog({
  state,
  names,
  now,
  said,
  onForward,
  onClose,
}: {
  readonly state: ChatState;
  readonly names: ChatNames;
  readonly now: number;
  /** What is being sent on. */
  readonly said: string;
  readonly onForward: (conversationIds: readonly string[]) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const picker = useStaffChatPicker({
    named: false,
    room: CHAT_FORWARD_MAX,
    onDone: (_, conversationIds) => onForward(conversationIds),
  });
  const { chosen } = picker;
  const targets = forwardTargets(state, names, picker.query, now);
  const conversations = conversationsOf(state);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={t('auth.chat.forward.title')}
      description={<OverflowText text={said.replace(/[ \t\r\n]+/g, ' ')} />}
      closeLabel={t('core.action.close')}
      size="md"
      note={
        picker.peopleMissing
          ? { text: t('auth.chat.forward.need'), tone: 'danger' }
          : chosen.size >= CHAT_FORWARD_MAX
            ? { text: t('auth.chat.forward.room', { count: CHAT_FORWARD_MAX }) }
            : null
      }
      footer={
        <Button
          label={
            chosen.size === 0
              ? t('auth.chat.forward.submit')
              : t('auth.chat.forward.count', { count: chosen.size })
          }
          icon={Forward}
          variant="primary"
          onClick={picker.submit}
          data-testid={`${TEST_ID}.forward.submit`}
        />
      }
      testId={`${TEST_ID}.forward`}
    >
      <div className="flex flex-col gap-3">
        <div className="sticky -top-4 z-10 bg-surface pt-1 pb-1">
          <SearchField
            value={picker.query}
            onChange={picker.setQuery}
            placeholder={t('auth.chat.forward.search')}
            label={t('auth.chat.forward.search')}
            clearLabel={t('core.action.clearSearch')}
            autoFocus
            testId={`${TEST_ID}.forward.search`}
          />
          {chosen.size === 0 ? null : (
            // A search hides the ticked rows, and the button only counts them.
            <p
              className="pt-2 text-small break-words text-text"
              aria-live="polite"
              data-testid={`${TEST_ID}.forward.chosen`}
            >
              {t('auth.chat.forward.chosen', { names: chosenTitles(state, names, chosen, now) })}
            </p>
          )}
        </div>
        <ul className="-mx-2 flex min-h-64 flex-col">
          {targets.length === 0 ? (
            <li className="px-2 py-6 text-center text-body text-text-muted">
              {t('auth.chat.forward.empty')}
            </li>
          ) : (
            targets.map((target) => {
              const checked = chosen.has(target.id);
              return (
                <li key={target.id}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => picker.toggle(target.id)}
                    data-testid={`${TEST_ID}.forward.${target.id}`}
                    className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <ChatFaceMark
                      face={faceOf(conversations.get(target.id)!, state.userId, target.title)}
                      name={target.title}
                      size={32}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-body font-semibold break-words text-text">
                        {target.title}
                      </span>
                      {target.about === null ? null : (
                        <span className="text-small break-words text-text-muted">
                          {target.about}
                        </span>
                      )}
                    </span>
                    <TickBox checked={checked} />
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </Dialog>
  );
}

export function PeopleDialog({
  state,
  step,
  onStep,
  onPerson,
  onCreate,
  onAdd,
}: {
  readonly state: ChatState;
  readonly step: PeopleStep;
  /** Moves between the steps; null closes. */
  readonly onStep: (step: PeopleStep | null) => void;
  readonly onPerson: (userId: string) => void;
  readonly onCreate: (title: string, userIds: readonly string[]) => void;
  readonly onAdd: (conversationId: string, userIds: readonly string[]) => void;
}): React.JSX.Element {
  // Each step starts clean: its own search, nobody chosen.
  return (
    <PeopleStepDialog
      key={step.kind}
      state={state}
      step={step}
      onStep={onStep}
      onPerson={onPerson}
      onCreate={onCreate}
      onAdd={onAdd}
    />
  );
}

function PeopleStepDialog({
  state,
  step,
  onStep,
  onPerson,
  onCreate,
  onAdd,
}: Parameters<typeof PeopleDialog>[0]): React.JSX.Element {
  const without = useMemo(
    () =>
      step.kind === 'add'
        ? new Set(
            conversationsOf(state)
              .get(step.conversationId)
              ?.members.map((member) => member.userId) ?? [],
          )
        : NOBODY,
    [state, step],
  );
  const picker = useStaffChatPicker({
    named: step.kind === 'group',
    room: CHAT_GROUP_MEMBERS_MAX - 1 - without.size,
    onDone: (title, userIds) => {
      if (step.kind === 'group') onCreate(title, userIds);
      else if (step.kind === 'add') onAdd(step.conversationId, userIds);
    },
  });
  const people = useMemo(
    () => pickPeople(state, picker.query, without),
    [state, picker.query, without],
  );
  const many = step.kind !== 'pick';
  const action = step.kind === 'group' ? t('auth.chat.group.create') : t('auth.chat.group.add');

  return (
    <Dialog
      open
      onRequestClose={() => onStep(null)}
      title={
        step.kind === 'pick'
          ? t('auth.chat.pick.title')
          : step.kind === 'group'
            ? t('auth.chat.group.title')
            : t('auth.chat.group.add')
      }
      closeLabel={t('core.action.close')}
      size="md"
      note={picker.peopleMissing ? { text: t('auth.chat.group.needPeople'), tone: 'danger' } : null}
      footer={
        many ? (
          <>
            {step.kind === 'group' ? (
              <Button
                label={t('core.action.back')}
                variant="secondary"
                onClick={() => onStep({ kind: 'pick' })}
              />
            ) : null}
            <Button
              label={
                picker.chosen.size === 0
                  ? action
                  : `${action} (${t('auth.chat.picked', { count: picker.chosen.size })})`
              }
              variant="primary"
              onClick={picker.submit}
              data-testid={`${TEST_ID}.people.submit`}
            />
          </>
        ) : undefined
      }
      testId={`${TEST_ID}.people.${step.kind}`}
    >
      <div className="flex flex-col gap-3">
        {/* What is asked stays in reach while a long list of people scrolls under it. */}
        <div className="sticky -top-4 z-10 flex flex-col gap-3 bg-surface pt-1 pb-1">
          {step.kind === 'group' ? (
            <TextField
              label={t('auth.chat.group.name')}
              value={picker.title}
              onChange={(event) => picker.setTitle(event.target.value)}
              error={picker.nameMissing ? t('auth.chat.group.needName') : undefined}
              placeholder={t('auth.chat.group.namePlaceholder')}
              maxLength={CHAT_TITLE_MAX}
              autoFocus
              data-testid={`${TEST_ID}.group.name`}
            />
          ) : null}
          {step.kind === 'group' ? (
            <span className="pt-2 text-small font-semibold text-text-muted">
              {t('auth.chat.group.people')}
            </span>
          ) : null}
          <SearchField
            value={picker.query}
            onChange={picker.setQuery}
            placeholder={t('auth.chat.pick.search')}
            label={t('auth.chat.pick.search')}
            clearLabel={t('core.action.clearSearch')}
            autoFocus={step.kind !== 'group'}
            testId={`${TEST_ID}.people.search`}
          />
        </div>
        <ul className="-mx-2 flex min-h-64 flex-col">
          {step.kind === 'pick' && picker.query.trim() === '' ? (
            <li>
              <button
                type="button"
                onClick={() => onStep({ kind: 'group' })}
                data-testid={`${TEST_ID}.newGroup`}
                className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-left text-body font-semibold text-primary transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span
                  aria-hidden
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-info-bg"
                >
                  <Users size={16} />
                </span>
                {t('auth.chat.newGroup')}
              </button>
            </li>
          ) : null}
          {people.length === 0 ? (
            <li className="px-2 py-6 text-center text-body text-text-muted">
              {t('auth.chat.pick.empty')}
            </li>
          ) : (
            people.map((pick) => (
              <PersonRow
                key={pick.userId}
                pick={pick}
                checked={many ? picker.chosen.has(pick.userId) : undefined}
                onPress={() => (many ? picker.toggle(pick.userId) : onPerson(pick.userId))}
              />
            ))
          )}
        </ul>
      </div>
    </Dialog>
  );
}

const STEP = {
  makeAdmin: { label: 'auth.chat.group.makeAdmin', icon: ShieldCheck },
  takeAdmin: { label: 'auth.chat.group.takeAdmin', icon: ShieldOff },
  remove: { label: 'auth.chat.group.remove', icon: UserMinus },
} as const satisfies Record<ChatMemberStep, { label: string; icon: LucideIcon }>;

/** What an admin can do about someone in the group; its room is kept where there is nothing. */
function MemberMenu({
  row,
  steps,
  onStep,
}: {
  readonly row: ChatMemberRow;
  readonly steps: readonly ChatMemberStep[];
  readonly onStep: (step: ChatMemberStep) => void;
}): React.JSX.Element {
  if (steps.length === 0) return <span className="size-8 shrink-0" />;
  return (
    <Menu
      align="end"
      trigger={
        <IconButton
          icon={EllipsisVertical}
          label={t('auth.chat.group.memberMore', { name: row.name })}
          size="sm"
          className="shrink-0"
          data-testid={`${TEST_ID}.member.more.${row.userId}`}
        />
      }
      items={steps.map((step) => ({
        key: step,
        label: t(STEP[step].label),
        icon: STEP[step].icon,
        tone: step === 'remove' ? 'danger' : 'plain',
        separated: step === 'remove' && steps.length > 1,
        onSelect: () => onStep(step),
      }))}
    />
  );
}

export function GroupInfoDialog({
  controller,
  state,
  conversationId,
  onClose,
  onAdd,
  onMedia,
  onLeft,
}: {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly conversationId: string;
  readonly onClose: () => void;
  readonly onAdd: () => void;
  /** Opens the photos, videos and files of this conversation. */
  readonly onMedia: () => void;
  /** After leaving the group: no conversation is open. */
  readonly onLeft: () => void;
}): React.JSX.Element | null {
  const conversation = conversationsOf(state).get(conversationId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ChatMemberRow | null>(null);
  const [leaving, setLeaving] = useState(false);
  if (conversation === undefined) return null;
  const title = conversationTitle(conversation, state.userId, namesOf(state));
  const group = conversation.kind === 'group';
  const runs = runsGroup(conversation, state.userId);
  const canAdd = groupAllows(conversation, state.userId, 'add');
  const canLeave = groupAllows(conversation, state.userId, 'leave');
  // One to one there is nobody to list: who it is with is said above.
  const direct = conversation.kind === 'direct';
  const rows = direct ? [] : memberRows(state, conversation);
  const peer = peerOf(state, conversation);
  const saveName = (): void => {
    const next = (renaming ?? '').trim();
    if (next !== '' && next !== title) controller.renameGroup(conversationId, next);
    setRenaming(null);
  };

  return (
    <>
      <Dialog
        open
        onRequestClose={onClose}
        title={group ? t('auth.chat.group.info') : direct ? t('auth.chat.kept.info') : title}
        closeLabel={t('core.action.close')}
        size="md"
        aside={
          canLeave ? (
            <Button
              label={t('auth.chat.group.leave')}
              icon={LogOut}
              variant="dangerText"
              edge="start"
              onClick={() => setLeaving(true)}
              data-testid={`${TEST_ID}.leave`}
            />
          ) : undefined
        }
        footer={
          canAdd ? (
            <Button
              label={t('auth.chat.group.add')}
              icon={UserPlus}
              variant="secondary"
              onClick={onAdd}
              data-testid={`${TEST_ID}.add`}
            />
          ) : canLeave ? null : undefined
        }
        testId={`${TEST_ID}.infoDialog`}
      >
        <div className="flex flex-col gap-4">
          {renaming === null ? (
            <div className="flex items-center gap-3">
              <ChatFaceMark face={faceOf(conversation, state.userId, title)} name={title} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-bold break-words text-text">{title}</span>
                <span className="text-small text-text-muted">
                  {conversationSubtitle(conversation)}
                </span>
              </div>
              {runs ? (
                <Button
                  label={t('auth.chat.group.rename')}
                  icon={Pencil}
                  variant="text"
                  size="sm"
                  onClick={() => setRenaming(title)}
                  data-testid={`${TEST_ID}.rename`}
                />
              ) : null}
            </div>
          ) : (
            <form
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                saveName();
              }}
            >
              <TextField
                label={t('auth.chat.group.name')}
                value={renaming}
                onChange={(event) => setRenaming(event.target.value)}
                maxLength={CHAT_TITLE_MAX}
                autoFocus
                className="min-w-0 flex-1"
                data-testid={`${TEST_ID}.rename.field`}
              />
              <Button
                label={t('core.action.undo')}
                variant="secondary"
                onClick={() => setRenaming(null)}
              />
              <Button
                label={t('core.action.save')}
                variant="primary"
                type="submit"
                disabled={renaming.trim() === ''}
                data-testid={`${TEST_ID}.rename.save`}
              />
            </form>
          )}
          {peer === null || (peer.roles === '' && peer.stores === '') ? null : (
            <FactGrid>
              {peer.roles === '' ? null : (
                <Fact label={t('auth.chat.group.role')} value={peer.roles} />
              )}
              {peer.stores === '' ? null : (
                <Fact label={t('auth.chat.group.place')} value={peer.stores} />
              )}
            </FactGrid>
          )}
          <Switch
            label={t('auth.chat.mute.switch')}
            caption={t('auth.chat.mute.note')}
            checked={conversation.muted}
            onChange={(muted) => controller.mute(conversationId, muted)}
            testId={`${TEST_ID}.info.mute`}
          />
          <button
            type="button"
            onClick={onMedia}
            className="-mx-2 flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-2 text-left text-body font-semibold text-text hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
            data-testid={`${TEST_ID}.info.media`}
          >
            <Images size={20} aria-hidden className="shrink-0 text-primary" />
            <span className="flex-1">{t('auth.chat.kept.open')}</span>
            <ChevronRight size={16} aria-hidden className="shrink-0 text-text-muted" />
          </button>
          <ul className="-mx-2 flex flex-col empty:hidden">
            {rows.map((row) => (
              <li
                key={row.userId}
                className="flex min-h-12 items-center gap-3 px-2 py-1.5"
                data-testid={`${TEST_ID}.member.${row.userId}`}
              >
                <Avatar userId={row.userId} name={row.name} size={32} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body font-semibold break-words text-text">
                    {row.me ? `${row.name} (${t('auth.chat.you')})` : row.name}
                  </span>
                  {row.stores === '' && row.about === null ? null : (
                    <span className="text-small break-words text-text-muted">
                      {row.about ?? row.stores}
                    </span>
                  )}
                </span>
                {row.admin ? (
                  <Chip label={t('auth.chat.group.admin')} icon={ShieldCheck} tone="info" />
                ) : null}
                {runs ? (
                  <MemberMenu
                    row={row}
                    steps={memberSteps(conversation, state.userId, row.userId)}
                    onStep={(step) => {
                      if (step === 'remove') setRemoving(row);
                      else controller.setAdmin(conversationId, row.userId, step === 'makeAdmin');
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        title={t('auth.chat.group.removeConfirm.title', { name: removing?.name ?? '' })}
        message={t('auth.chat.group.removeConfirm.body', { name: removing?.name ?? '' })}
        confirmLabel={t('auth.chat.group.removeConfirm.confirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (removing !== null) controller.removeMember(conversationId, removing.userId);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
        testId={`${TEST_ID}.removeConfirm`}
      />
      <ConfirmDialog
        open={leaving}
        title={t('auth.chat.group.leaveConfirm.title')}
        message={t('auth.chat.group.leaveConfirm.body')}
        confirmLabel={t('auth.chat.group.leaveConfirm.confirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          controller.removeMember(conversationId, state.userId);
          setLeaving(false);
          onLeft();
        }}
        onCancel={() => setLeaving(false)}
        testId={`${TEST_ID}.leaveConfirm`}
      />
    </>
  );
}

type Versions =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly versions: readonly { readonly body: string; readonly replacedAt: number }[];
    };

export function VersionsDialog({
  controller,
  messageId,
  onClose,
}: {
  readonly controller: ChatController;
  readonly messageId: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [versions, setVersions] = useState<Versions>({ kind: 'loading' });
  useEffect(() => {
    let current = true;
    void controller.versions(messageId).then((answer) => {
      if (!current) return;
      setVersions(
        answer.ok ? { kind: 'ready', versions: answer.value.versions } : { kind: 'failed' },
      );
    });
    return () => {
      current = false;
    };
  }, [controller, messageId]);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={t('auth.chat.versions.title')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId={`${TEST_ID}.versions`}
    >
      {versions.kind === 'loading' ? (
        <div className="flex justify-center py-4">
          <Spinner />
        </div>
      ) : versions.kind === 'failed' ? (
        <p className="text-body text-text-muted">{t('auth.chat.versions.failed')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {versions.versions.map((version, index) => (
            <li key={index} className="flex flex-col gap-1 rounded-sm bg-surface-alt px-3 py-2">
              <span className="text-body break-words whitespace-pre-wrap text-text">
                {drawnText(version.body)}
              </span>
              <span className="text-small text-text-muted">
                {formatDayTime(version.replacedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

function ReaderNames({
  title,
  names,
  none,
  read,
  seen = false,
  testId,
}: {
  /** The group that has confirmed: marked with a green tick, the other with a clock. */
  readonly read: boolean;
  /** Reading and not confirming: marked as the message's own ticks are. */
  readonly seen?: boolean | undefined;
  readonly title: string;
  readonly names: ChatReaders['read'];
  readonly none: string;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-1" data-testid={testId}>
      <h3 className="flex items-center gap-1.5 text-small font-bold text-text-muted">
        {seen ? (
          <Tick tick={read ? 'read' : 'sent'} />
        ) : read ? (
          <CircleCheck size={14} aria-hidden className="shrink-0 text-success" />
        ) : (
          <Clock size={14} aria-hidden className="shrink-0" />
        )}
        {`${title} (${String(names.length)})`}
      </h3>
      {names.length === 0 ? (
        <p className="text-body text-text-muted">{none}</p>
      ) : (
        <ul className="flex flex-col">
          {names.map(({ name, about }, at) => (
            <li key={at} className="flex flex-col py-1">
              <span className="text-body text-text">{name}</span>
              {about === null ? null : <span className="text-small text-text-muted">{about}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Who has and has not confirmed an announcement, for its writer: the waiting ones first. */
export function ReadersDialog({
  readers,
  onClose,
}: {
  readonly readers: ChatReaders;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={t('auth.chat.announce.who')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId={`${TEST_ID}.readers.list`}
    >
      <div className="flex flex-col gap-4">
        <ReaderNames
          title={t('auth.chat.announce.waiting')}
          names={readers.waiting}
          none={t('auth.chat.announce.everyone')}
          read={false}
          testId={`${TEST_ID}.readers.waiting`}
        />
        <ReaderNames
          title={t('auth.chat.announce.read')}
          names={readers.read}
          none={t('auth.chat.announce.nobody')}
          read
          testId={`${TEST_ID}.readers.read`}
        />
      </div>
    </Dialog>
  );
}

/** Who has read one of the person's own messages and who has not ("Info pesan"). */
export function MessageInfoDialog({
  title,
  said,
  readers,
  onClose,
}: {
  readonly title: string;
  readonly said: string;
  readonly readers: ChatReaders;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={title}
      closeLabel={t('core.action.close')}
      size="sm"
      testId={`${TEST_ID}.messageInfo`}
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-md bg-surface-alt px-3 py-2">
          <OverflowText
            text={said.replace(/[ \t\r\n]+/g, ' ')}
            lines={2}
            className="text-body text-text"
          />
        </div>
        <ReaderNames
          title={t('auth.chat.readers.read')}
          names={readers.read}
          none={t('auth.chat.readers.nobody')}
          read
          seen
          testId={`${TEST_ID}.messageInfo.read`}
        />
        <ReaderNames
          title={t('auth.chat.readers.waiting')}
          names={readers.waiting}
          none={t('auth.chat.readers.everyone')}
          read={false}
          seen
          testId={`${TEST_ID}.messageInfo.waiting`}
        />
      </div>
    </Dialog>
  );
}

/** Whose task a message becomes and by when: one person of its chat and, if wanted, a day. */
export function TaskDialog({
  form,
  state,
  conversation,
  now,
}: {
  readonly form: StaffChatTaskForm;
  readonly state: ChatState;
  readonly conversation: ChatConversation;
  readonly now: number;
}): React.JSX.Element | null {
  if (form.target === null) return null;
  const fresh = form.target.task === null;
  return (
    <Dialog
      open
      onRequestClose={form.close}
      title={t(fresh ? 'auth.chat.task.make' : 'auth.chat.task.change')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId={`${TEST_ID}.task.form`}
      footer={
        <Button
          label={t(fresh ? 'auth.chat.task.make' : 'core.action.save')}
          icon={ClipboardCheck}
          variant="primary"
          disabled={!form.canSave}
          onClick={form.save}
          data-testid={`${TEST_ID}.task.save`}
        />
      }
    >
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-1">
          <h3 className="text-small font-bold text-text-muted">{t('auth.chat.task.whose')}</h3>
          <ul
            role="radiogroup"
            aria-label={t('auth.chat.task.whose')}
            className="-mx-2 max-h-48 overflow-y-auto"
          >
            {memberRows(state, conversation).map((person) => {
              const picked = form.assigneeId === person.userId;
              return (
                <li key={person.userId}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={picked}
                    onClick={() => form.setAssignee(person.userId)}
                    data-testid={`${TEST_ID}.task.for.${person.userId}`}
                    className={clsx(
                      'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary',
                      picked ? 'bg-info-bg' : 'hover:bg-surface-alt',
                    )}
                  >
                    <Avatar userId={person.userId} name={person.name} size={32} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-body font-semibold break-words text-text">
                        {person.me ? `${person.name} (${t('auth.chat.you')})` : person.name}
                      </span>
                      {person.about === null ? null : (
                        <span className="text-small break-words text-text-muted">
                          {person.about}
                        </span>
                      )}
                    </span>
                    {picked ? (
                      <Check size={18} aria-hidden className="shrink-0 text-primary" />
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-small font-bold text-text-muted">{t('auth.chat.task.when')}</h3>
          <Segmented
            options={form.dues.map((choice) => ({
              value: choice.key,
              label: taskDueChoice(choice, now),
            }))}
            value={form.due}
            onChange={form.setDue}
            label={t('auth.chat.task.when')}
            testId={`${TEST_ID}.task.due`}
          />
        </section>
      </div>
    </Dialog>
  );
}

function TaskRows({
  title,
  rows,
  onOpen,
  onDone,
  testId,
}: {
  readonly title: string;
  readonly rows: readonly ChatTaskRow[];
  readonly onOpen: (row: ChatTaskRow) => void;
  readonly onDone: (row: ChatTaskRow, done: boolean) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-1" data-testid={testId}>
      <h3 className="text-small font-bold text-text-muted">
        {`${title} (${String(rows.length)})`}
      </h3>
      <ul className="-mx-2 flex flex-col">
        {rows.map((row) => {
          const step = row.steps.includes('done')
            ? 'done'
            : row.steps.includes('reopen')
              ? 'reopen'
              : null;
          const Mark = row.done ? CircleCheck : Circle;
          const mark = (
            <Mark size={22} aria-hidden className={row.done ? 'text-success' : 'text-text-muted'} />
          );
          return (
            <li
              key={row.messageId}
              className="flex items-start gap-1 rounded-sm hover:bg-surface-alt"
              data-testid={`${TEST_ID}.task.row.${row.messageId}`}
            >
              {step === null ? (
                <span className="flex size-10 shrink-0 items-center justify-center">{mark}</span>
              ) : (
                <Tooltip
                  label={t(step === 'done' ? 'auth.chat.task.markDone' : 'auth.chat.task.reopen')}
                  side="top"
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={row.done}
                    aria-label={t(
                      step === 'done' ? 'auth.chat.task.markDone' : 'auth.chat.task.reopen',
                    )}
                    onClick={() => onDone(row, step === 'done')}
                    data-testid={`${TEST_ID}.task.mark`}
                    className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    {mark}
                  </button>
                </Tooltip>
              )}
              <button
                type="button"
                onClick={() => onOpen(row)}
                data-testid={`${TEST_ID}.task.open`}
                className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <OverflowText
                    text={row.text}
                    lines={2}
                    className={clsx(
                      'text-body',
                      row.done ? 'text-text-muted' : 'font-semibold text-text',
                    )}
                  />
                  <span className="text-small break-words text-text-muted">{row.who}</span>
                  {row.due === null || row.done ? null : (
                    <span
                      className={clsx(
                        'text-small',
                        row.late ? 'font-semibold text-danger' : 'text-text-muted',
                      )}
                    >
                      {row.due}
                    </span>
                  )}
                </span>
                <ChevronRight size={16} aria-hidden className="shrink-0 text-text-muted" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The person's tasks from chat: theirs to do, asked of others, finished lately. The round mark
 * finishes a task or takes that back; the row opens the message it was made from.
 */
export function TasksDialog({
  controller,
  state,
  now,
  onOpen,
  onClose,
}: {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly now: number;
  readonly onOpen: (conversationId: string, messageId: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const list = useMemo(() => {
    const names = namesOf(state);
    const conversations = conversationsOf(state);
    return taskList(
      state,
      {
        person: names.person,
        conversation: (id) => {
          const conversation = conversations.get(id);
          return conversation === undefined
            ? null
            : conversationTitle(conversation, state.userId, names);
        },
      },
      now,
    );
  }, [state, now]);
  const open = (row: ChatTaskRow): void => onOpen(row.conversationId, row.messageId);
  const done = (row: ChatTaskRow, to: boolean): void => controller.doneTask(row.messageId, to);
  const none = list.mine.length + list.asked.length + list.done.length === 0;
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={t('auth.chat.task.title')}
      closeLabel={t('core.action.close')}
      size="md"
      testId={`${TEST_ID}.tasks`}
    >
      {none ? (
        <StatePanel
          icon={ClipboardCheck}
          title={t('auth.chat.task.none')}
          hint={t('auth.chat.task.noneHint')}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <TaskRows
            title={t('auth.chat.task.mine')}
            rows={list.mine}
            onOpen={open}
            onDone={done}
            testId={`${TEST_ID}.tasks.mine`}
          />
          <TaskRows
            title={t('auth.chat.task.asked')}
            rows={list.asked}
            onOpen={open}
            onDone={done}
            testId={`${TEST_ID}.tasks.asked`}
          />
          <TaskRows
            title={t('auth.chat.task.finished')}
            rows={list.done}
            onOpen={open}
            onDone={done}
            testId={`${TEST_ID}.tasks.done`}
          />
        </div>
      )}
    </Dialog>
  );
}
