/**
 * Chat, the place (product-scope.md, "Internal chat"): the list of conversations, one opened,
 * and the steps that start one or change a group. One step shows at a time; back walks them the
 * way they were entered.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { waiting } from '@bolusi/device/models/chat/state';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import {
  type DiscardGuard,
  type OverseenStart,
  useStaffChat,
  type StaffChatCards,
  type LocationAccess,
  type StaffChatFiles,
  type StaffChatPhotos,
  type StaffChatVideos,
  type StaffChatMediaVisit,
  useStaffChatMedia,
  useStaffChatSearch,
  useStaffChatTyping,
  useStaffChatDay,
  useStaffChatUnread,
} from '@bolusi/modules/screen-kit';
import { useOutOfSight } from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { setConversationInFront } from '../../push/tap-source.js';

import { namesOf } from '@bolusi/device/models/chat/rules';
import { hasMedia } from '@bolusi/device/models/chat/media';
import { dayLaterText } from '@bolusi/device/models/chat/day';
import { heldFinds } from '@bolusi/device/models/chat/search';
import { conversationTitle } from '@bolusi/device/models/chat/words';
import type { ChatSearchAsk } from '@bolusi/schemas';

import { ChatAll } from './ChatAll.js';
import { ChatInbox } from './ChatInbox.js';
import { ChatInfo } from './ChatInfo.js';
import { ChatMediaScreen } from './ChatMedia.js';
import { ChatPeople } from './ChatPeople.js';
import type { ChatVoices } from './voice.js';
import { ChatRoom } from './ChatRoom.js';
import { ChatTasks } from './ChatTasks.js';
import { useAppInFront } from './room-size.js';

export type ChatView =
  | { readonly kind: 'inbox' }
  | Room
  /** The person's tasks. */
  | { readonly kind: 'tasks' }
  /** Every conversation, for an owner. */
  | { readonly kind: 'all'; readonly start?: OverseenStart | undefined }
  /** The search of one conversation. */
  | { readonly kind: 'search'; readonly id: string; readonly from?: Room | undefined }
  | { readonly kind: 'pick' }
  | { readonly kind: 'group' }
  | { readonly kind: 'info'; readonly id: string; readonly from?: Room | undefined }
  | { readonly kind: 'add'; readonly id: string; readonly from?: Room | undefined }
  /** The photos, videos, files and links of one conversation. */
  | { readonly kind: 'media'; readonly id: string; readonly from?: Room | undefined };

/** An open conversation. A page of it holds the one it was opened from, which back returns to. */
interface Room {
  readonly kind: 'room';
  readonly id: string;
  readonly find?: string | undefined;
  /** Said as it opens: what was asked for is not quite what opened. */
  readonly note?: string | undefined;
  /** Opened from the search of this conversation, which back returns to. */
  readonly searched?: boolean | undefined;
  /** Opened from the list of tasks, which back returns to. */
  readonly tasked?: boolean | undefined;
  /** Opened from outside Chat (a Tanya AI answer), which back returns to. */
  readonly asked?: boolean | undefined;
  /** Opened from its photos and files, with the conversation those were opened from. */
  readonly kept?: Room | null | undefined;
}

const INBOX: ChatView = { kind: 'inbox' };

/** The conversation again, no longer looking for the message it opened at. */
const roomAgain = ({
  id,
  from,
}: {
  readonly id: string;
  readonly from?: Room | undefined;
}): Room => ({
  ...from,
  kind: 'room',
  id,
  find: undefined,
  note: undefined,
});

function backFrom(view: ChatView): ChatView {
  switch (view.kind) {
    case 'room':
      if (view.kept !== undefined) {
        return { kind: 'media', id: view.id, from: view.kept ?? undefined };
      }
      if (view.tasked === true) return { kind: 'tasks' };
      return view.searched === true ? { kind: 'search', id: view.id } : INBOX;
    case 'search':
      return roomAgain(view);
    case 'group':
      return { kind: 'pick' };
    case 'info':
      return roomAgain(view);
    case 'add':
    case 'media':
      return { kind: 'info', id: view.id, from: view.from };
    default:
      return INBOX;
  }
}

export interface ChatAsked {
  readonly conversationId: string;
  readonly nonce: number;
  readonly messageId?: string | undefined;
}

export interface ChatHomeProps {
  readonly controller: ChatController;
  /** The clock, read at each draw: "Hari ini" and the 15 minutes to change a message follow it. */
  readonly now: () => number;
  readonly offline: boolean;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** Published while a step is open, so hardware back closes it; null on the list. */
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
  /** Puts a message's words on the clipboard. */
  readonly copyText: (text: string) => void;
  /** The camera, the gallery and the photos themselves; absent where the device has none. */
  readonly photos?: StaffChatPhotos | undefined;
  /** The microphone, the player and the voice notes themselves; absent where the device has none. */
  readonly voices?: ChatVoices | undefined;
  readonly videos?: StaffChatVideos | undefined;
  readonly files?: StaffChatFiles | undefined;
  /** Reads where the phone is, for "Kirim lokasi saya"; absent where it cannot. */
  readonly location?: LocationAccess | undefined;
  readonly cards?: StaffChatCards | undefined;
  /** The person may send announcements. */
  readonly canAnnounce?: boolean | undefined;
  /** The person may read every conversation, as an owner does. */
  readonly canOversee?: boolean | undefined;
  /**
   * A conversation to show now (a tapped notification), or a message in one (a Tanya AI answer);
   * a new `nonce` asks again.
   */
  readonly open?: ChatAsked | null | undefined;
  /** `open` was taken up: it is not asked again when Chat is next shown. */
  readonly onOpened?: (() => void) | undefined;
  /** Back out of a message opened from outside Chat: to where it was opened. */
  readonly onReturn?: (() => void) | undefined;
  /** Where the place opens (the visual harness); the list otherwise. */
  readonly initialView?: ChatView | undefined;
}

export function ChatHome({
  controller,
  now,
  offline,
  syncChip,
  avatar,
  onRegisterSurfaceNav,
  copyText,
  photos,
  voices,
  videos,
  files,
  location,
  cards,
  open: asked = null,
  onOpened,
  onReturn,
  canAnnounce = false,
  canOversee = false,
  initialView = INBOX,
}: ChatHomeProps): React.JSX.Element {
  const state = useStaffChat(controller);
  const [view, setView] = useState<ChatView>(initialView);
  // What arrives in the conversation on screen is not notified over it.
  const outOfSight = useOutOfSight();
  const roomShown = view.kind === 'room' && !outOfSight ? view.id : null;
  useEffect(() => {
    setConversationInFront(roomShown);
    return () => setConversationInFront(null);
  }, [roomShown]);
  // Who types is asked only while the list is what the person is looking at.
  const typing = useStaffChatTyping(
    controller,
    useAppInFront() && !outOfSight && !offline && view.kind === 'inbox',
  );
  /** Asked for but not on this phone yet, as a group the person was just added to. */
  const [awaited, setAwaited] = useState<string | null>(null);
  const awaitedHere = awaited !== null && conversationsOf(state).has(awaited);
  useEffect(() => {
    if (awaited === null) return undefined;
    if (awaitedHere) {
      setAwaited(null);
      setView((now) => (now.kind === 'inbox' ? { kind: 'room', id: awaited } : now));
      return undefined;
    }
    let live = true;
    void controller.sync().finally(() => {
      if (live) setAwaited((now) => (now === awaited ? null : now));
    });
    return () => {
      live = false;
    };
  }, [awaited, awaitedHere, controller]);
  // What an open conversation asks before it is left, while a voice note is being recorded there.
  const leaveRoom = useRef<DiscardGuard | null>(null);
  const onRegisterLeave = useCallback((guard: DiscardGuard | null) => {
    leaveRoom.current = guard;
  }, []);
  const askedNow = useRef({ asked, onOpened, state, canOversee });
  askedNow.current = { asked, onOpened, state, canOversee };
  const askedNonce = asked?.nonce ?? null;
  useEffect(() => {
    const { asked: now, onOpened: taken, state: held, canOversee: overseer } = askedNow.current;
    if (now === null) return;
    const { conversationId: id, messageId } = now;
    const go = (): void => {
      if (messageId === undefined) {
        const here = conversationsOf(held).has(id);
        setAwaited(here ? null : id);
        setView(here ? { kind: 'room', id } : INBOX);
      }
      // One the person is not in is read as an owner reads it.
      else if (overseer && !conversationsOf(held).has(id)) {
        setView({ kind: 'all', start: { conversationId: id, messageId } });
      } else setView({ kind: 'room', id, find: messageId, asked: true });
    };
    if (leaveRoom.current === null) go();
    else leaveRoom.current(go);
    taken?.();
  }, [askedNonce]);

  // Messages being ticked in the open conversation: back ends that before it leaves the room.
  const closeSelection = useRef<(() => void) | null>(null);
  const onSelecting = useCallback((close: (() => void) | null) => {
    closeSelection.current = close;
  }, []);
  const closeOverseen = useRef<(() => void) | null>(null);
  const onOverseen = useCallback((close: (() => void) | null) => {
    closeOverseen.current = close;
  }, []);

  // A conversation the person is no longer in closes under them.
  const open =
    view.kind === 'room' ||
    view.kind === 'search' ||
    view.kind === 'info' ||
    view.kind === 'add' ||
    view.kind === 'media'
      ? view.id
      : null;
  const gone = open !== null && state.cursor > 0 && !conversationsOf(state).has(open);
  useEffect(() => {
    if (gone) setView(INBOX);
  }, [gone]);

  const back = useCallback((): void => {
    setView(backFrom(view));
    if ((view.kind === 'room' && view.asked === true) || (view.kind === 'all' && view.start)) {
      onReturn?.();
    }
  }, [view, onReturn]);
  // Held here, so a search and its finds are still there on the way back from a conversation.
  const stateNow = useRef(state);
  stateNow.current = state;
  const search = useStaffChatSearch({
    search: controller.search,
    held: useCallback((ask: ChatSearchAsk) => heldFinds(stateNow.current, ask), []),
    remember: controller.rememberSearch,
  });
  const clearSearch = search.clear;
  const searching = search.stage !== 'idle' || search.text !== '';
  const unreadOnly = useStaffChatUnread(search);
  const { on: narrowed, off: showAll } = unreadOnly;
  useEffect(() => {
    if (view.kind === 'inbox') {
      // Back from what was searched is the list of conversations, before it leaves Chat.
      onRegisterSurfaceNav?.(
        searching || narrowed
          ? {
              handleBack: () => {
                clearSearch();
                showAll();
                return true;
              },
              requestLeave: (leave) => leave(),
              listBeside: true,
            }
          : null,
      );
      return () => onRegisterSurfaceNav?.(null);
    }
    onRegisterSurfaceNav?.({
      handleBack: () => {
        // A conversation an owner is reading closes to the list of them first.
        if (view.kind === 'all' && closeOverseen.current !== null) closeOverseen.current();
        else if (view.kind === 'room' && closeSelection.current !== null) closeSelection.current();
        else if (leaveRoom.current !== null) leaveRoom.current(back);
        else back();
        return true;
      },
      requestLeave: (leave) => leave(),
    });
    return () => onRegisterSurfaceNav?.(null);
  }, [view, back, onRegisterSurfaceNav, searching, clearSearch, narrowed, showAll]);

  // The search of one conversation, held here too so it is still there on the way back from a
  // find. It asks about the conversation it was last opened for.
  const [searched, setSearched] = useState<string | null>(null);
  const within = useStaffChatSearch({
    search: controller.search,
    held: useCallback((ask: ChatSearchAsk) => heldFinds(stateNow.current, ask), []),
    remember: controller.rememberSearch,
    conversationId: searched,
  });
  const clearWithin = within.clear;
  const searchIn = useCallback(
    (id: string) => {
      if (id !== searched) clearWithin();
      setSearched(id);
      setView((now) => ({ kind: 'search', id, from: now.kind === 'room' ? now : undefined }));
    },
    [searched, clearWithin],
  );
  // Held here as well: back from a message, the page is as it was left.
  const [visit, setVisit] = useState<StaffChatMediaVisit | null>(() =>
    initialView.kind === 'media' ? { conversationId: initialView.id } : null,
  );
  const media = useStaffChatMedia({
    visit,
    search: controller.search,
    held: useCallback((ask: ChatSearchAsk) => heldFinds(stateNow.current, ask), []),
    shows: hasMedia,
  });
  const day = useStaffChatDay({
    conversationId: view.kind === 'search' ? view.id : null,
    find: controller.findDay,
    onFound: (messageId, asked, later) =>
      setView((from) =>
        from.kind === 'search'
          ? {
              kind: 'room',
              id: from.id,
              find: messageId,
              note: later === null ? undefined : dayLaterText(asked, later, now()),
              searched: true,
            }
          : from,
      ),
  });
  const titleOf = (id: string): string => {
    const conversation = conversationsOf(state).get(id);
    return conversation === undefined
      ? ''
      : conversationTitle(conversation, state.userId, namesOf(state));
  };
  const at = now();

  switch (view.kind) {
    case 'inbox':
      return (
        <ChatInbox
          state={state}
          now={at}
          offline={offline}
          shared={controller.shared()}
          copyText={copyText}
          waiting={waiting(state).filter((change) => change.type === 'message.send').length}
          syncChip={syncChip}
          avatar={avatar}
          search={search}
          onOpen={(id, find) => setView({ kind: 'room', id, find })}
          onNew={() => setView({ kind: 'pick' })}
          onTasks={() => setView({ kind: 'tasks' })}
          onAll={canOversee ? () => setView({ kind: 'all' }) : undefined}
          recent={state.searches}
          onForget={controller.forgetSearches}
          onMute={controller.mute}
          onTop={controller.keepTop}
          unreadOnly={unreadOnly}
          onMark={(id, unread) =>
            unread ? controller.markUnread(id, true) : controller.markRead(id)
          }
          typing={typing}
          onSeen={controller.discard}
        />
      );
    case 'search':
      return (
        <ChatInbox
          state={state}
          now={at}
          offline={offline}
          shared={controller.shared()}
          waiting={0}
          syncChip={null}
          avatar={null}
          search={within}
          onOpen={(id, find) => setView({ kind: 'room', id, find, searched: true })}
          onNew={back}
          recent={state.searches}
          onForget={controller.forgetSearches}
          onMute={controller.mute}
          onSeen={controller.discard}
          scope={{
            conversationId: view.id,
            title: titleOf(view.id),
            onBack: back,
            day,
            since: state.conversations.get(view.id)?.createdAt,
          }}
        />
      );
    case 'room':
      return (
        <ChatRoom
          key={view.id}
          find={view.find}
          note={view.note}
          onSelecting={onSelecting}
          controller={controller}
          state={state}
          conversationId={view.id}
          now={at}
          offline={offline}
          onBack={back}
          onInfo={() => setView({ kind: 'info', id: view.id, from: view })}
          onRegisterLeave={onRegisterLeave}
          onSearch={() => searchIn(view.id)}
          copyText={copyText}
          photos={photos}
          voices={voices}
          videos={videos}
          files={files}
          location={location}
          cards={cards}
          canAnnounce={canAnnounce}
        />
      );
    case 'tasks':
      return (
        <ChatTasks
          controller={controller}
          state={state}
          now={at}
          onBack={back}
          onOpen={(id, find) => setView({ kind: 'room', id, find, tasked: true })}
        />
      );
    case 'all':
      return (
        <ChatAll
          controller={controller}
          state={state}
          now={at}
          onBack={back}
          start={view.start}
          onRoom={onOverseen}
          photos={photos}
          voices={voices}
          videos={videos}
          files={files}
          cards={cards}
        />
      );
    case 'pick':
      return (
        <ChatPeople
          state={state}
          mode={{
            kind: 'pick',
            onPerson: (userId) => setView({ kind: 'room', id: controller.openDirect(userId) }),
            onGroup: () => setView({ kind: 'group' }),
          }}
          onBack={back}
        />
      );
    case 'group':
      return (
        <ChatPeople
          state={state}
          mode={{
            kind: 'group',
            onCreate: (title, userIds) =>
              setView({ kind: 'room', id: controller.createGroup(title, userIds) }),
          }}
          onBack={back}
        />
      );
    case 'info':
      return (
        <ChatInfo
          controller={controller}
          state={state}
          conversationId={view.id}
          onBack={back}
          onAdd={() => setView({ kind: 'add', id: view.id, from: view.from })}
          onMedia={() => {
            setVisit({ conversationId: view.id });
            setView({ kind: 'media', id: view.id, from: view.from });
          }}
          onLeft={() => setView(INBOX)}
        />
      );
    case 'media':
      return (
        <ChatMediaScreen
          media={media}
          state={state}
          now={at}
          loadPhoto={photos?.load}
          onBack={back}
          onOpen={(find) => setView({ kind: 'room', id: view.id, find, kept: view.from ?? null })}
        />
      );
    case 'add': {
      const members = new Set(
        conversationsOf(state)
          .get(view.id)
          ?.members.map((member) => member.userId) ?? [],
      );
      return (
        <ChatPeople
          state={state}
          mode={{
            kind: 'add',
            members,
            onAdd: (userIds) => {
              controller.addMembers(view.id, userIds);
              setView({ kind: 'info', id: view.id, from: view.from });
            },
          }}
          onBack={back}
        />
      );
    }
  }
}
