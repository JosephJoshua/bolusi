// The staff chat on any screen (product-scope.md, "Internal chat"): the device's chats as they
// change, and one open conversation's writing: the text being typed, the message it answers or
// rewrites, and the page of older messages being fetched. Phone and PC draw this; the rules live
// here once. Named apart from `chat.tsx`, which is a Tanya AI conversation.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { CHAT_MEDIA_MAX, type ChatAttachment } from '@bolusi/schemas';

import type { PhotoCapture } from './media.js';
import { useThumbnailState, type ThumbnailLoader, type ThumbnailState } from './thumbnail.js';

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
  send(
    conversationId: string,
    body: string,
    replyTo?: string | null,
    media?: readonly ChatAttachment[],
  ): string;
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

/** What the device gives the chat for photos; a part it lacks is absent and not offered. */
export interface StaffChatPhotos {
  /** The camera. */
  readonly capture?: PhotoCapture | undefined;
  /** A picture already on the device. */
  readonly pick?: PhotoCapture | undefined;
  /** A photo by what the message says of it, checked against that before it is shown. */
  readonly load: ThumbnailLoader;
}

/** One photo of a message, as far as it is on this device. */
export function useStaffChatPhoto(load: ThumbnailLoader, photo: ChatAttachment): ThumbnailState {
  return useThumbnailState(load, {
    kind: 'signed',
    mediaId: photo.mediaId,
    sha256: photo.sha256,
    mime: photo.mime,
  });
}

/** Every photo of one message, each as far as it is on this device (the viewer pages over them). */
export function useStaffChatPhotoStates(
  load: ThumbnailLoader,
  photos: readonly ChatAttachment[],
): readonly ThumbnailState[] {
  const [states, setStates] = useState<Readonly<Record<string, ThumbnailState>>>({});
  const key = photos.map((photo) => `${photo.mediaId}:${photo.sha256}`).join(',');
  const photosRef = useRef(photos);
  photosRef.current = photos;
  useEffect(() => {
    let active = true;
    setStates({});
    for (const { mediaId, sha256, mime } of photosRef.current) {
      const put = (state: ThumbnailState): void => {
        if (active) setStates((was) => ({ ...was, [mediaId]: state }));
      };
      // A photo that cannot be fetched is not there yet; it is never drawn unchecked.
      load({ kind: 'signed', mediaId, sha256, mime }).then(put, () => put({ kind: 'unavailable' }));
    }
    return () => {
      active = false;
    };
  }, [key, load]);
  return photos.map((photo) => states[photo.mediaId] ?? { kind: 'loading' });
}

/** Where a photo for a message comes from: the camera, or a picture already on the device. */
export type StaffChatPhotoSource = 'camera' | 'file';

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
  /** The photos the next message goes out with, in order. */
  readonly photos: readonly ChatAttachment[];
  /** The sources a photo can be added from now: none while rewriting, or once the message is full. */
  readonly photoSources: readonly StaffChatPhotoSource[];
  readonly addPhoto: (source: StaffChatPhotoSource) => void;
  readonly removePhoto: (mediaId: string) => void;
  /** The last photo could not be taken in: said under the field until the next try. */
  readonly photoFailed: boolean;
  readonly older: StaffChatOlder;
  readonly loadOlder: () => void;
}

export function useStaffChatRoom({
  actions,
  conversationId,
  unread,
  onSent,
  capture,
  pick,
}: {
  readonly actions: StaffChatRoomActions;
  readonly conversationId: string;
  /** Messages here the person has not seen: while the conversation is open they count as seen. */
  readonly unread: number;
  /** After a message is sent, so the screen can show its newest line. */
  readonly onSent?: (() => void) | undefined;
  /** The camera, and a picture from the device; absent where the device offers none. */
  readonly capture?: PhotoCapture | undefined;
  readonly pick?: PhotoCapture | undefined;
}): StaffChatRoom {
  const [text, setText] = useState('');
  const [replying, setReplying] = useState<StaffChatTarget | null>(null);
  const [editing, setEditing] = useState<StaffChatTarget | null>(null);
  const [older, setOlder] = useState<StaffChatOlder>('idle');
  const [photos, setPhotos] = useState<readonly ChatAttachment[]>([]);
  const [photoFailed, setPhotoFailed] = useState(false);

  useEffect(() => {
    if (unread > 0) actions.markRead(conversationId);
  }, [actions, conversationId, unread]);

  const body = text.trim();
  // A rewrite changes the text only; a new message says something or shows something.
  const canSend =
    editing === null
      ? body !== '' || photos.length > 0
      : body !== '' && body !== editing.text.trim();

  const submit = useCallback(() => {
    if (!canSend) return;
    if (editing !== null) actions.edit(editing.messageId, body);
    else actions.send(conversationId, body, replying?.messageId ?? null, photos);
    setText('');
    setReplying(null);
    setEditing(null);
    setPhotos([]);
    setPhotoFailed(false);
    if (editing === null) onSent?.();
  }, [actions, body, canSend, conversationId, editing, onSent, photos, replying]);

  const full = photos.length >= CHAT_MEDIA_MAX;
  const photoSources: readonly StaffChatPhotoSource[] =
    editing !== null || full
      ? []
      : [
          ...(capture === undefined ? [] : ['camera' as const]),
          ...(pick === undefined ? [] : ['file' as const]),
        ];
  const addPhoto = useCallback(
    (source: StaffChatPhotoSource) => {
      const take = source === 'camera' ? capture : pick;
      if (take === undefined) return;
      setPhotoFailed(false);
      take().then(
        (captured) => {
          if (captured === null) return;
          const { mediaId, sha256, mime, sizeBytes } = captured.mediaRef;
          setPhotos((was) =>
            was.length >= CHAT_MEDIA_MAX || was.some((photo) => photo.mediaId === mediaId)
              ? was
              : [...was, { kind: 'image', mediaId, sha256, mime, sizeBytes }],
          );
        },
        () => setPhotoFailed(true),
      );
    },
    [capture, pick],
  );
  const removePhoto = useCallback((mediaId: string) => {
    setPhotos((was) => was.filter((photo) => photo.mediaId !== mediaId));
  }, []);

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
      setPhotos([]);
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
    photos,
    photoSources,
    addPhoto,
    removePhoto,
    photoFailed,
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
