// The staff chat on any screen (product-scope.md, "Internal chat"): the device's chats as they
// change, and one open conversation's writing: the text being typed, the message it answers or
// rewrites, and the page of older messages being fetched. Phone and PC draw this; the rules live
// here once. Named apart from `chat.tsx`, which is a Tanya AI conversation.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/** Something that holds a state and says when it changed (the device's chat controller). */
export interface StaffChatSource<S> {
  state(): S;
  subscribe(listener: () => void): () => void;
}

/** The chats as the device holds them now, redrawn on every change. */
export function useStaffChat<S>(source: StaffChatSource<S>): S {
  return useSyncExternalStore(source.subscribe, source.state, source.state);
}

/** What an open conversation asks of the controller. */
export interface StaffChatRoomActions {
  send(conversationId: string, body: string, replyTo?: string | null): string;
  edit(messageId: string, body: string): void;
  markRead(conversationId: string): void;
  loadOlder(conversationId: string): Promise<string>;
}

/** The message being answered or rewritten, as the bar over the field shows it. */
export interface StaffChatTarget {
  readonly messageId: string;
  /** Whose message it is, in words ("Anda", "Ani"). */
  readonly author: string;
  readonly text: string;
}

export type StaffChatOlder = 'idle' | 'loading' | 'offline' | 'failed';

export interface StaffChatRoom {
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly replying: StaffChatTarget | null;
  readonly editing: StaffChatTarget | null;
  readonly reply: (target: StaffChatTarget) => void;
  /** Puts the message's text in the field to change it. */
  readonly edit: (target: StaffChatTarget) => void;
  /** Leaves the answer or the rewrite; a rewrite's text goes with it. */
  readonly cancel: () => void;
  readonly canSend: boolean;
  readonly submit: () => void;
  readonly older: StaffChatOlder;
  readonly loadOlder: () => void;
}

export function useStaffChatRoom({
  actions,
  conversationId,
  unread,
  onSent,
}: {
  readonly actions: StaffChatRoomActions;
  readonly conversationId: string;
  /** Messages here the person has not seen: while the conversation is open they count as seen. */
  readonly unread: number;
  /** After a message is sent, so the screen can show its newest line. */
  readonly onSent?: (() => void) | undefined;
}): StaffChatRoom {
  const [text, setText] = useState('');
  const [replying, setReplying] = useState<StaffChatTarget | null>(null);
  const [editing, setEditing] = useState<StaffChatTarget | null>(null);
  const [older, setOlder] = useState<StaffChatOlder>('idle');

  useEffect(() => {
    if (unread > 0) actions.markRead(conversationId);
  }, [actions, conversationId, unread]);

  const body = text.trim();
  const canSend = body !== '' && (editing === null || body !== editing.text.trim());

  const submit = useCallback(() => {
    if (!canSend) return;
    if (editing !== null) actions.edit(editing.messageId, body);
    else actions.send(conversationId, body, replying?.messageId ?? null);
    setText('');
    setReplying(null);
    setEditing(null);
    if (editing === null) onSent?.();
  }, [actions, body, canSend, conversationId, editing, onSent, replying]);

  const loadOlder = useCallback(() => {
    if (older === 'loading') return;
    setOlder('loading');
    void actions.loadOlder(conversationId).then((outcome) => {
      setOlder(outcome === 'offline' ? 'offline' : outcome === 'failed' ? 'failed' : 'idle');
    });
  }, [actions, conversationId, older]);

  return {
    text,
    setText,
    replying,
    editing,
    reply: useCallback((target: StaffChatTarget) => {
      setEditing((was) => {
        if (was !== null) setText('');
        return null;
      });
      setReplying(target);
    }, []),
    edit: useCallback((target: StaffChatTarget) => {
      setReplying(null);
      setEditing(target);
      setText(target.text);
    }, []),
    cancel: useCallback(() => {
      setEditing((was) => {
        if (was !== null) setText('');
        return null;
      });
      setReplying(null);
    }, []),
    canSend,
    submit,
    older,
    loadOlder,
  };
}

/** Choosing several people, for a new group (with its name) or to add to one. */
export interface StaffChatPicker {
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly title: string;
  readonly setTitle: (title: string) => void;
  readonly chosen: ReadonlySet<string>;
  readonly toggle: (userId: string) => void;
  /** The group has no name yet: shown on the name's field after a try. */
  readonly nameMissing: boolean;
  /** Nobody was chosen: shown after a try, gone once someone is. */
  readonly peopleMissing: boolean;
  readonly submit: () => void;
}

const NOBODY: ReadonlySet<string> = new Set();

export function useStaffChatPicker({
  named,
  room,
  onDone,
}: {
  /** A new group: it needs a name. */
  readonly named: boolean;
  /** How many people can still be chosen. */
  readonly room: number;
  readonly onDone: (title: string, userIds: readonly string[]) => void;
}): StaffChatPicker {
  const [query, setQuery] = useState('');
  const [title, setTitleText] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NOBODY);
  const [nameMissing, setNameMissing] = useState(false);
  const [peopleMissing, setPeopleMissing] = useState(false);

  const toggle = useCallback(
    (userId: string) => {
      setPeopleMissing(false);
      setChosen((was) => {
        const next = new Set(was);
        if (next.has(userId)) next.delete(userId);
        else if (next.size < room) next.add(userId);
        return next;
      });
    },
    [room],
  );
  const setTitle = useCallback((text: string) => {
    setNameMissing(false);
    setTitleText(text);
  }, []);
  const submit = (): void => {
    if (named && title.trim() === '') setNameMissing(true);
    else if (chosen.size === 0) setPeopleMissing(true);
    else onDone(title.trim(), [...chosen]);
  };

  return {
    query,
    setQuery,
    title,
    setTitle,
    chosen,
    toggle,
    nameMissing,
    peopleMissing,
    submit,
  };
}
