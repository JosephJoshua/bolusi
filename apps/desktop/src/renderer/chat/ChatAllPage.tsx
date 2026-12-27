// Every conversation, for an owner (product-scope.md, "Internal chat"): the list read from the
// server on the left, one of them read through on the right with what was deleted and what a
// message said before it was edited. Nothing here is written, answered or kept on the PC.
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  overseenEntries,
  overseenFinds,
  overseenRows,
  overseenTitle,
  type OverseenEntry,
  type OverseenRow,
} from '@bolusi/device/models/chat/oversee';
import { namesOf } from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { t } from '@bolusi/i18n';
import {
  ARRIVED_MS,
  useStaffChatOversight,
  type OverseenStart,
  type StaffChatOversightRoom,
  type StaffChatOversightStage,
  type ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import type { ChatPhoto as ChatAttachment } from '@bolusi/schemas';
import {
  Button,
  IconButton,
  OverflowText,
  SearchField,
  Spinner,
  StatePanel,
  ToggleChip,
} from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  ArrowLeft,
  Eye,
  Lock,
  MessagesSquare,
  Pencil,
  Trash2,
  TriangleAlert,
  WifiOff,
} from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
} from 'react';

import { FindRow } from './finds.js';
import { ChatFaceMark, MessagePhotoViewer } from './parts.js';

const TEST_ID = 'desktop.chat.all';

export type OverseenMessageEntry = Extract<OverseenEntry, { readonly kind: 'message' }>;

export interface ChatAllPageProps {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly now: number;
  /** Back to the person's own chats, or to what `backLabel` says. */
  readonly onBack: () => void;
  readonly backLabel?: string | undefined;
  /** A message of one of them to open at. */
  readonly start?: OverseenStart | undefined;
  readonly loadPhoto: ThumbnailLoader | undefined;
  /** Draws one message as Chat draws it, with nothing on it to press. */
  readonly bubble: (
    entry: OverseenMessageEntry,
    onOpenPhoto: (entry: OverseenMessageEntry, index: number) => void,
    marked: boolean,
  ) => ReactNode;
}

export function ChatAllPage({
  controller,
  state,
  now,
  onBack,
  backLabel,
  start,
  loadPhoto,
  bubble,
}: ChatAllPageProps): React.JSX.Element {
  const all = useStaffChatOversight({
    oversee: controller.oversee,
    overseeHistory: controller.overseeHistory,
    overseeSearch: controller.overseeSearch,
    start,
  });
  /** The find opened last, lit while its conversation is read. */
  const [openedFind, setOpenedFind] = useState<string | null>(null);
  const names = useMemo(() => namesOf(state), [state]);
  const rows = useMemo(
    () => overseenRows(all.conversations, names, state.userId, now, all.text),
    [all.conversations, names, state.userId, now, all.text],
  );
  const { room, search } = all;
  const finds = useMemo(
    () => overseenFinds(search.finds, all.conversations, names, state.userId, now, all.text),
    [search.finds, all.conversations, names, state.userId, now, all.text],
  );
  const searching = search.stage !== 'idle';
  const named = all.deletedOnly ? [] : rows;
  const moreNearEnd = (event: UIEvent<HTMLElement>): void => {
    const { scrollTop, clientHeight, scrollHeight } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight < 200) search.more();
  };
  return (
    <div className="flex min-h-0 flex-1" data-testid={TEST_ID}>
      <aside className="flex min-h-0 w-72 shrink-0 flex-col border-r border-border xl:w-90">
        <div className="flex flex-col gap-3 p-3 pt-4">
          <div className="flex items-center gap-1">
            <IconButton
              icon={ArrowLeft}
              label={backLabel ?? t('auth.chat.all.toChat')}
              size="sm"
              className="shrink-0"
              onClick={onBack}
              data-testid={`${TEST_ID}.back`}
            />
            <h1 className="min-w-0 flex-1 text-title font-bold text-text">
              {t('auth.chat.all.open')}
            </h1>
          </div>
          {all.stage === 'ready' && all.conversations.length > 0 ? (
            <>
              <SearchField
                value={all.text}
                onChange={all.setText}
                placeholder={t('auth.chat.all.search')}
                label={t('auth.chat.all.search')}
                clearLabel={t('core.action.clearSearch')}
                testId={`${TEST_ID}.search`}
              />
              {all.deletedOffered ? (
                <div className="flex">
                  <ToggleChip
                    label={t('auth.chat.all.deletedOnly')}
                    icon={Trash2}
                    selected={all.deletedOnly}
                    onToggle={all.toggleDeleted}
                    testId={`${TEST_ID}.deletedOnly`}
                  />
                </div>
              ) : null}
            </>
          ) : null}
        </div>
        {all.stage !== 'ready' ? (
          <Trouble stage={all.stage} onRetry={all.reload} testId={`${TEST_ID}.state`} />
        ) : all.conversations.length === 0 ? (
          <div className="px-3 py-6">
            <StatePanel
              icon={MessagesSquare}
              title={t('auth.chat.all.none')}
              hint={t('auth.chat.all.noneHint')}
              testId={`${TEST_ID}.none`}
            />
          </div>
        ) : search.stage === 'found' && finds.length === 0 && named.length === 0 ? (
          <p
            className="px-4 py-6 text-center text-body text-text-muted"
            data-testid={`${TEST_ID}.noMatch`}
          >
            {t('auth.chat.find.none')}
          </p>
        ) : (
          <ul
            className="min-h-0 flex-1 overflow-y-auto px-1 pb-3"
            data-testid={`${TEST_ID}.list`}
            onScroll={moreNearEnd}
          >
            {searching && named.length > 0 ? <Heading text={t('auth.chat.find.names')} /> : null}
            {named.map((row) => (
              <Row
                key={row.id}
                row={row}
                open={room?.conversation.id === row.id && openedFind === null}
                onOpen={() => {
                  setOpenedFind(null);
                  all.open(row.id);
                }}
              />
            ))}
            {!searching ||
            named.length === 0 ||
            (search.stage === 'found' && finds.length === 0) ? null : (
              <Heading text={t('auth.chat.find.messages')} />
            )}
            {finds.map((find) => (
              <FindRow
                key={find.messageId}
                find={find}
                face={find.face}
                faceName={find.faceName}
                open={find.messageId === openedFind && room !== null}
                note={find.note === null ? null : { text: find.note, deleted: find.deleted }}
                onOpen={() => {
                  setOpenedFind(find.messageId);
                  all.openAt(find);
                }}
              />
            ))}
            {search.stage === 'searching' || search.loadingMore ? (
              <Note>
                <Spinner />
                {t('auth.chat.find.searching')}
              </Note>
            ) : search.stage === 'offline' || search.stage === 'failed' ? (
              <Note>
                {t(
                  search.stage === 'offline'
                    ? 'auth.chat.all.searchOffline'
                    : 'auth.chat.find.failed',
                )}
              </Note>
            ) : null}
          </ul>
        )}
      </aside>
      {room === null ? (
        <div className="flex min-w-0 flex-1 items-center justify-center">
          <StatePanel icon={Eye} title={t('auth.chat.all.pickOne')} testId={`${TEST_ID}.pick`} />
        </div>
      ) : (
        <Reading
          key={room.conversation.id}
          room={room}
          title={overseenTitle(room.conversation, names, state.userId)}
          state={state}
          now={now}
          loadPhoto={loadPhoto}
          bubble={bubble}
        />
      )}
    </div>
  );
}

function Heading({ text }: { readonly text: string }): React.JSX.Element {
  return <li className="px-2 pt-2 pb-1 text-small font-semibold text-text-muted">{text}</li>;
}

/** Under the finds: what is going on, or why there are none. */
function Note({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <li
      className="flex items-center justify-center gap-2 px-2 py-3 text-center text-small text-text-muted"
      data-testid={`${TEST_ID}.findNote`}
    >
      {children}
    </li>
  );
}

/** Asked, or why nothing came: no connection, not the person's to read, or a failed read. */
function Trouble({
  stage,
  onRetry,
  testId,
}: {
  readonly stage: Exclude<StaffChatOversightStage, 'ready'>;
  readonly onRetry: () => void;
  readonly testId: string;
}): React.JSX.Element {
  if (stage === 'loading') {
    return (
      <div className="flex flex-1 items-center justify-center py-8" data-testid={testId}>
        <Spinner />
      </div>
    );
  }
  if (stage === 'refused') {
    return (
      <div className="flex flex-1 items-center justify-center px-3 py-6">
        <StatePanel
          icon={Lock}
          title={t('auth.chat.all.refusedTitle')}
          hint={t('auth.chat.all.refusedHint')}
          testId={testId}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-1 items-center justify-center px-3 py-6">
      <StatePanel
        icon={stage === 'offline' ? WifiOff : TriangleAlert}
        title={t(stage === 'offline' ? 'auth.chat.all.offlineTitle' : 'auth.chat.all.failedTitle')}
        hint={t(stage === 'offline' ? 'auth.chat.all.offlineHint' : 'auth.chat.all.failedHint')}
        action={
          <Button
            label={t('core.action.retry')}
            variant="secondary"
            size="sm"
            onClick={onRetry}
            data-testid={`${testId}.retry`}
          />
        }
        testId={testId}
      />
    </div>
  );
}

function Row({
  row,
  open,
  onOpen,
}: {
  readonly row: OverseenRow;
  readonly open: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <li>
      <button
        type="button"
        aria-current={open ? 'true' : undefined}
        onClick={onOpen}
        data-testid={`${TEST_ID}.row`}
        className={clsx(
          'flex w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary',
          open ? 'bg-info-bg' : 'hover:bg-surface-alt',
        )}
      >
        <ChatFaceMark face={row.face} name={row.faceName} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <OverflowText text={row.title} lines={2} className="text-body font-semibold text-text" />
          <span className="flex flex-wrap items-center gap-x-3 text-small text-text-muted">
            {row.meta}
            {row.deleted === null ? null : (
              <span
                className="flex items-center gap-1 font-semibold text-danger"
                data-testid={`${TEST_ID}.row.deleted`}
              >
                <Trash2 size={14} aria-hidden className="shrink-0" />
                {row.deleted}
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

function Reading({
  room,
  title,
  state,
  now,
  loadPhoto,
  bubble,
}: {
  readonly room: StaffChatOversightRoom;
  readonly title: string;
  readonly state: ChatState;
  readonly now: number;
  readonly loadPhoto: ThumbnailLoader | undefined;
  readonly bubble: ChatAllPageProps['bubble'];
}): React.JSX.Element {
  const names = useMemo(() => namesOf(state), [state]);
  const entries = useMemo(
    () => overseenEntries(state, room.conversation, room.messages, names, now),
    [state, room.conversation, room.messages, names, now],
  );
  const [viewing, setViewing] = useState<{
    readonly photos: readonly ChatAttachment[];
    readonly index: number;
    readonly title: string;
  } | null>(null);
  const openPhoto = (entry: OverseenMessageEntry, index: number): void =>
    setViewing({
      photos: entry.line.media,
      index,
      title: names.person(entry.line.authorId) ?? '…',
    });
  // The newest line is on show when the conversation opens; an earlier page fetched above leaves
  // the view where it is.
  const lines = useRef<HTMLDivElement>(null);
  const newest = room.messages[room.messages.length - 1]?.id;
  useLayoutEffect(() => {
    const node = lines.current;
    if (node !== null) node.scrollTop = node.scrollHeight;
  }, [newest, room.stage]);
  // The message it was opened at is brought into view and marked for a moment.
  const foundLine = useRef<HTMLDivElement>(null);
  const [marked, setMarked] = useState<string | null>(null);
  const { found } = room;
  useEffect(() => {
    if (found === null) return undefined;
    foundLine.current?.scrollIntoView({ block: 'center' });
    setMarked(found);
    const timer = setTimeout(() => setMarked(null), ARRIVED_MS);
    return () => clearTimeout(timer);
  }, [found]);
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid={`${TEST_ID}.room`}>
      <header className="flex items-center gap-3 border-b border-border px-6 py-3">
        <h2 className="min-w-0 flex-1 text-heading font-bold break-words text-text">{title}</h2>
      </header>
      {room.stage !== 'ready' ? (
        <Trouble stage={room.stage} onRetry={room.retry} testId={`${TEST_ID}.roomState`} />
      ) : (
        <div ref={lines} className="min-h-0 flex-1 scroll-pane-6 py-3">
          <div className="mx-auto flex max-w-3xl flex-col gap-1">
            {room.hasOlder ? (
              <div className="flex justify-center pb-2">
                {room.loadingOlder ? (
                  <Spinner />
                ) : (
                  <Button
                    label={t('auth.chat.older')}
                    variant="text"
                    size="sm"
                    onClick={room.loadOlder}
                    data-testid={`${TEST_ID}.older`}
                  />
                )}
              </div>
            ) : null}
            {entries.map((entry) =>
              entry.kind === 'day' || entry.kind === 'new' ? (
                <p key={entry.key} className="flex justify-center py-2">
                  <span className="rounded-full bg-surface-alt px-3 py-0.5 text-small font-semibold text-text-muted">
                    {entry.text}
                  </span>
                </p>
              ) : entry.kind === 'note' ? (
                <p key={entry.key} className="py-1 text-center text-small text-text-muted">
                  {entry.text}
                </p>
              ) : (
                <div
                  key={entry.key}
                  ref={entry.line.id === room.found ? foundLine : undefined}
                  className="flex flex-col gap-1"
                >
                  {bubble(entry, openPhoto, entry.line.id === marked)}
                  {entry.mark === undefined || entry.mark.earlier.length === 0 ? null : (
                    <div
                      className={clsx(
                        'flex max-w-[78%] flex-col gap-1',
                        entry.line.mine ? 'items-end self-end' : 'items-start self-start',
                      )}
                      data-testid={`${TEST_ID}.mark`}
                    >
                      {entry.mark.earlier.map((earlier, at) => (
                        <div
                          key={at}
                          className="ml-3 flex flex-col rounded-sm border border-border bg-surface px-3 py-1"
                          data-testid={`${TEST_ID}.earlier`}
                        >
                          <span className="flex items-center gap-1.5 text-small font-semibold text-text-muted">
                            <Pencil size={14} aria-hidden className="shrink-0" />
                            {t('auth.chat.all.editedAt', { when: earlier.when })}
                          </span>
                          <span className="text-small break-words whitespace-pre-wrap text-text-muted">
                            {earlier.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ),
            )}
          </div>
        </div>
      )}
      <p
        className="flex items-center justify-center gap-2 border-t border-border px-6 py-3 text-body text-text-muted"
        data-testid={`${TEST_ID}.readOnly`}
      >
        <Eye size={18} aria-hidden className="shrink-0" />
        {t('auth.chat.all.readOnly')}
      </p>
      {viewing === null || loadPhoto === undefined ? null : (
        <MessagePhotoViewer
          photos={viewing.photos}
          index={viewing.index}
          load={loadPhoto}
          title={viewing.title}
          onIndexChange={(index) => setViewing({ ...viewing, index })}
          onClose={() => setViewing(null)}
        />
      )}
    </section>
  );
}
