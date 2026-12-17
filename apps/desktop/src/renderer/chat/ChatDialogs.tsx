// The chat's dialogs on the PC: who to write to (one person, a new group, more people for a
// group), who is in a group, and what a message said before it was changed.
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  faceOf,
  groupAllows,
  memberRows,
  namesOf,
  pickPeople,
  runsGroup,
  type ChatMemberRow,
  type ChatPick,
} from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import {
  conversationSubtitle,
  conversationTitle,
  drawnText,
} from '@bolusi/device/models/chat/words';
import { formatDayTime, t } from '@bolusi/i18n';
import { useStaffChatPicker } from '@bolusi/modules/screen-kit';
import { CHAT_GROUP_MEMBERS_MAX, CHAT_TITLE_MAX } from '@bolusi/schemas';
import {
  Avatar,
  Button,
  Chip,
  ConfirmDialog,
  Dialog,
  SearchField,
  Spinner,
  TextField,
} from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  Check,
  CircleCheck,
  Clock,
  LogOut,
  Pencil,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { ChatFaceMark } from './parts.js';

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
          {pick.stores === '' ? null : (
            <span className="text-small break-words text-text-muted">{pick.stores}</span>
          )}
        </span>
        {checked === undefined ? null : (
          <span
            aria-hidden
            className={clsx(
              'flex size-5 shrink-0 items-center justify-center rounded-sm border',
              checked ? 'border-primary bg-primary text-white' : 'border-border bg-surface',
            )}
          >
            {checked ? <Check size={14} /> : null}
          </span>
        )}
      </button>
    </li>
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
      footer={
        many ? (
          <>
            {picker.peopleMissing ? (
              <span role="alert" className="mr-auto text-small text-danger">
                {t('auth.chat.group.needPeople')}
              </span>
            ) : null}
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

export function GroupInfoDialog({
  controller,
  state,
  conversationId,
  onClose,
  onAdd,
  onLeft,
}: {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly conversationId: string;
  readonly onClose: () => void;
  readonly onAdd: () => void;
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
  const rows = memberRows(state, conversation);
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
        title={group ? t('auth.chat.group.info') : title}
        closeLabel={t('core.action.close')}
        size="md"
        footer={
          canAdd || canLeave ? (
            <>
              {canLeave ? (
                <Button
                  label={t('auth.chat.group.leave')}
                  icon={LogOut}
                  variant="dangerText"
                  className="mr-auto"
                  onClick={() => setLeaving(true)}
                  data-testid={`${TEST_ID}.leave`}
                />
              ) : null}
              {canAdd ? (
                <Button
                  label={t('auth.chat.group.add')}
                  icon={UserPlus}
                  variant="secondary"
                  onClick={onAdd}
                  data-testid={`${TEST_ID}.add`}
                />
              ) : null}
            </>
          ) : undefined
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
          <ul className="-mx-2 flex flex-col">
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
                  {row.stores === '' ? null : (
                    <span className="text-small break-words text-text-muted">{row.stores}</span>
                  )}
                </span>
                {row.admin ? (
                  <Chip label={t('auth.chat.group.admin')} icon={ShieldCheck} tone="info" />
                ) : null}
                {runs && !row.me ? (
                  <Button
                    label={t('auth.chat.group.remove')}
                    variant="dangerText"
                    size="sm"
                    onClick={() => setRemoving(row)}
                    data-testid={`${TEST_ID}.remove.${row.userId}`}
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
  testId,
}: {
  /** The group that has confirmed: marked with a green tick, the other with a clock. */
  readonly read: boolean;
  readonly title: string;
  readonly names: readonly string[];
  readonly none: string;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-1" data-testid={testId}>
      <h3 className="flex items-center gap-1.5 text-small font-bold text-text-muted">
        {read ? (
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
          {names.map((name, at) => (
            <li key={at} className="py-1 text-body text-text">
              {name}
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
  readonly readers: { readonly read: readonly string[]; readonly waiting: readonly string[] };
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
