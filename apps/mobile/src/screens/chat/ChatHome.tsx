/**
 * Chat, the place (product-scope.md, "Internal chat"): the list of conversations, one opened,
 * and the steps that start one or change a group. One step shows at a time; back walks them the
 * way they were entered.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { waiting } from '@bolusi/device/models/chat/state';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import {
  useStaffChat,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPhotos,
  type StaffChatVideos,
  useStaffChatSearch,
} from '@bolusi/modules/screen-kit';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';

import { namesOf } from '@bolusi/device/models/chat/rules';
import { heldFinds } from '@bolusi/device/models/chat/search';
import { conversationTitle } from '@bolusi/device/models/chat/words';
import type { ChatSearchAsk } from '@bolusi/schemas';

import { ChatAll } from './ChatAll.js';
import { ChatInbox } from './ChatInbox.js';
import { ChatInfo } from './ChatInfo.js';
import { ChatPeople } from './ChatPeople.js';
import type { ChatVoices } from './voice.js';
import { ChatRoom } from './ChatRoom.js';
import { ChatTasks } from './ChatTasks.js';

export type ChatView =
  | { readonly kind: 'inbox' }
  | {
      readonly kind: 'room';
      readonly id: string;
      readonly find?: string | undefined;
      /** Opened from the search of this conversation, which back returns to. */
      readonly searched?: boolean | undefined;
      /** Opened from the list of tasks, which back returns to. */
      readonly tasked?: boolean | undefined;
    }
  /** The person's tasks. */
  | { readonly kind: 'tasks' }
  /** Every conversation, for an owner. */
  | { readonly kind: 'all' }
  /** The search of one conversation. */
  | { readonly kind: 'search'; readonly id: string }
  | { readonly kind: 'pick' }
  | { readonly kind: 'group' }
  | { readonly kind: 'info'; readonly id: string }
  | { readonly kind: 'add'; readonly id: string };

const INBOX: ChatView = { kind: 'inbox' };

function backFrom(view: ChatView): ChatView {
  switch (view.kind) {
    case 'room':
      if (view.tasked === true) return { kind: 'tasks' };
      return view.searched === true ? { kind: 'search', id: view.id } : INBOX;
    case 'search':
      return { kind: 'room', id: view.id };
    case 'group':
      return { kind: 'pick' };
    case 'info':
      return { kind: 'room', id: view.id };
    case 'add':
      return { kind: 'info', id: view.id };
    default:
      return INBOX;
  }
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
  readonly copyText?: ((text: string) => void) | undefined;
  /** The camera, the gallery and the photos themselves; absent where the device has none. */
  readonly photos?: StaffChatPhotos | undefined;
  /** The microphone, the player and the voice notes themselves; absent where the device has none. */
  readonly voices?: ChatVoices | undefined;
  readonly videos?: StaffChatVideos | undefined;
  readonly files?: StaffChatFiles | undefined;
  readonly cards?: StaffChatCards | undefined;
  /** The person may send announcements. */
  readonly canAnnounce?: boolean | undefined;
  /** The person may read every conversation, as an owner does. */
  readonly canOversee?: boolean | undefined;
  /** A conversation to show now (a tapped notification); a new `nonce` asks again. */
  readonly open?: { readonly conversationId: string; readonly nonce: number } | null | undefined;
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
  cards,
  open: asked = null,
  canAnnounce = false,
  canOversee = false,
  initialView = INBOX,
}: ChatHomeProps): React.JSX.Element {
  const state = useStaffChat(controller);
  const [view, setView] = useState<ChatView>(initialView);
  const askedId = asked?.conversationId ?? null;
  const askedNonce = asked?.nonce ?? null;
  useEffect(() => {
    if (askedId !== null) setView({ kind: 'room', id: askedId });
  }, [askedId, askedNonce]);

  const closeOverseen = useRef<(() => void) | null>(null);
  const onOverseen = useCallback((close: (() => void) | null) => {
    closeOverseen.current = close;
  }, []);

  // A conversation the person is no longer in closes under them.
  const open =
    view.kind === 'room' || view.kind === 'search' || view.kind === 'info' || view.kind === 'add'
      ? view.id
      : null;
  const gone = open !== null && state.cursor > 0 && !conversationsOf(state).has(open);
  useEffect(() => {
    if (gone) setView(INBOX);
  }, [gone]);

  useEffect(() => {
    if (view.kind === 'inbox') {
      onRegisterSurfaceNav?.(null);
      return;
    }
    onRegisterSurfaceNav?.({
      handleBack: () => {
        // A conversation an owner is reading closes to the list of them first.
        if (view.kind === 'all' && closeOverseen.current !== null) closeOverseen.current();
        else setView(backFrom(view));
        return true;
      },
      requestLeave: (leave) => leave(),
    });
    return () => onRegisterSurfaceNav?.(null);
  }, [view, onRegisterSurfaceNav]);

  // Held here, so a search and its finds are still there on the way back from a conversation.
  const stateNow = useRef(state);
  stateNow.current = state;
  const search = useStaffChatSearch({
    search: controller.search,
    held: useCallback((ask: ChatSearchAsk) => heldFinds(stateNow.current, ask), []),
    remember: controller.rememberSearch,
  });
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
      setView({ kind: 'search', id });
    },
    [searched, clearWithin],
  );
  const back = (): void => setView(backFrom(view));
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
          onSeen={controller.discard}
        />
      );
    case 'search':
      return (
        <ChatInbox
          state={state}
          now={at}
          offline={offline}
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
            title: titleOf(view.id),
            onBack: back,
          }}
        />
      );
    case 'room':
      return (
        <ChatRoom
          key={view.id}
          find={view.find}
          controller={controller}
          state={state}
          conversationId={view.id}
          now={at}
          offline={offline}
          onBack={back}
          onInfo={() => setView({ kind: 'info', id: view.id })}
          onSearch={() => searchIn(view.id)}
          copyText={copyText}
          photos={photos}
          voices={voices}
          videos={videos}
          files={files}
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
          onAdd={() => setView({ kind: 'add', id: view.id })}
          onLeft={() => setView(INBOX)}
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
              setView({ kind: 'info', id: view.id });
            },
          }}
          onBack={back}
        />
      );
    }
  }
}
