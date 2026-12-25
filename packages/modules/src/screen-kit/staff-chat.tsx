// The staff chat on any screen (product-scope.md, "Internal chat"): the device's chats as they
// change, and one open conversation's writing: the text being typed, the message it answers or
// rewrites, and the page of older messages being fetched. Phone and PC draw this; the rules live
// here once. Named apart from `chat.tsx`, which is a Tanya AI conversation.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import {
  AUDIO_MAX_SIZE_BYTES,
  CHAT_CARD_KINDS,
  CHAT_CARD_TITLE_MAX,
  CHAT_MEDIA_MAX,
  CHAT_VIDEO_MAX_SECONDS,
  storeDayOf,
  type ChatDocument,
  VOICE_NOTE_MAX_SECONDS,
  type ChatAttachment,
  type ChatCard,
  type ChatCardKind,
  type ChatCardRef,
  type ChatSentCard,
  type ChatPhoto,
  type ChatVideo,
  type ChatVoice,
} from '@bolusi/schemas';

import type { SearchHit, SearchSource } from './everywhere.js';
import type { CapturedVideo, PhotoCapture } from './media.js';
import { recordPress, type RecordOpener } from './record-opener.js';
import {
  useThumbnailState,
  type ThumbnailLoader,
  type ThumbnailRef,
  type ThumbnailState,
} from './thumbnail.js';
import { useVoice, type Voice, type VoiceClip, type VoiceRecorder } from './voice.js';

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
    card?: ChatSentCard | null,
    more?: {
      readonly mentions?: readonly string[] | undefined;
      readonly announcement?: boolean | undefined;
      readonly messageId?: string | undefined;
    },
  ): string;
  edit(messageId: string, body: string): void;
  /** The words in the conversation's field, kept for when the person comes back; blank for none. */
  setDraft(conversationId: string, text: string): void;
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
  /** Hands a photo to the device to keep or send on (the share sheet); absent where it cannot. */
  readonly share?: ((photo: ThumbnailRef) => Promise<'done' | 'failed'>) | undefined;
}

/** What the device gives the chat for short videos; a part it lacks is absent and not offered. */
export interface StaffChatVideos {
  /** The in-app recorder, already told its title and how long a clip may run. */
  readonly record?: (() => Promise<CapturedVideo | null>) | undefined;
  /** Plays a sent video full screen. */
  readonly play: (video: ChatVideo, title: string) => void;
}

/** What choosing a document came to: the kept document, or why there is none. */
export type StaffChatPickedFile = ChatDocument | 'tooLarge' | 'notKept' | null;

/** What the device gives the chat for documents (PDF); a part it lacks is absent and not offered. */
export interface StaffChatFiles {
  /** Lets the person choose a PDF and keeps it for sending; null when they chose none. */
  readonly pick?: (() => Promise<StaffChatPickedFile>) | undefined;
  /**
   * Hands a sent document on, once it is here and checked: `opened` when the app that opens a PDF
   * took it (a phone), `saved` when it is in the person's downloads (the PC).
   */
  readonly open: (file: ChatDocument) => Promise<'opened' | 'saved' | 'unavailable' | 'failed'>;
}

/**
 * What the app gives the chat for records sent as cards: where one is found to send, how a card
 * reads for the person here, and what opens it.
 */
export interface StaffChatCards {
  /** The places a record is found in to send; none where the person may find nothing. */
  readonly sources: readonly SearchSource[];
  /**
   * The record as this person may read it on this device now (its lines as the search shows
   * them); null where it is not kept here or not theirs to read.
   */
  readonly lookup: (card: ChatCardRef) => Promise<SearchHit | null>;
  /** Opens a card's record where it lives; absent where nothing opens from the chat. */
  readonly opener?: RecordOpener | undefined;
}

/** One kind of record a place gives the chat: where it is found, and how it reads here. */
export interface StaffChatCardPlace {
  readonly kind: ChatCardKind;
  readonly sources: readonly SearchSource[];
  /** The record as the person here may read it; null or a refusal where they may not. */
  readonly lookup: (id: string) => Promise<SearchHit | null>;
}

/**
 * The chat's cards from the places this person has on this device: found by each place's own
 * search, read by its own read (a refused or failed read leaves the card with what everyone
 * sees), and opened where the record lives.
 */
export function staffChatCardsOf(
  places: readonly StaffChatCardPlace[],
  open: RecordOpener['open'],
): StaffChatCards {
  const byKind = new Map(places.map((place) => [place.kind, place]));
  return {
    sources: places.flatMap((place) => place.sources),
    lookup: (card) =>
      byKind
        .get(card.kind)
        ?.lookup(card.id)
        .catch(() => null) ?? Promise.resolve(null),
    opener: { kinds: places.map((place) => place.kind), open },
  };
}

/** What is sent for something found, where the chat carries its kind as a card. */
function sentCardOf(hit: Pick<SearchHit, 'kind' | 'id' | 'title'>): ChatSentCard | null {
  const kind = CHAT_CARD_KINDS.find((known) => known === hit.kind);
  return kind === undefined
    ? null
    : { kind, id: hit.id, title: hit.title.slice(0, CHAT_CARD_TITLE_MAX) };
}

/**
 * One card as the person here may see it: the server's title until this device knows the record,
 * then the record's own lines; `press` opens it when it is here and this app opens its kind.
 */
/** A found record's facts, one a line. */
export function hitFacts(hit: SearchHit): readonly string[] {
  return hit.facts ?? (hit.detail === null ? [] : [hit.detail]);
}

export function useStaffChatCard(
  cards: Pick<StaffChatCards, 'lookup' | 'opener'> | undefined,
  card: ChatCard,
): {
  readonly title: string;
  /** What the person here may read of the record, one fact a line; none where they may not. */
  readonly facts: readonly string[];
  readonly press: (() => void) | undefined;
} {
  const [here, setHere] = useState<SearchHit | null>(null);
  const lookup = cards?.lookup;
  const { kind, id } = card;
  useEffect(() => {
    let live = true;
    setHere(null);
    if (lookup === undefined) return undefined;
    lookup({ kind, id }).then(
      (hit) => {
        if (live) setHere(hit);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [lookup, kind, id]);
  const opener = cards?.opener;
  return {
    title: here?.title ?? card.title,
    facts: here === null ? [] : hitFacts(here),
    press: here === null ? undefined : recordPress({ kind, id }, here.at, opener),
  };
}

export type StaffChatFileStage = 'idle' | 'opening' | 'saved' | 'unavailable' | 'failed';

/**
 * One sent document's press: it is fetched, checked and handed to the device only then. What went
 * wrong stays said until the next press.
 */
export function useStaffChatFile(
  open: StaffChatFiles['open'],
  file: ChatDocument,
): { readonly stage: StaffChatFileStage; readonly press: () => void } {
  const [stage, setStage] = useState<StaffChatFileStage>('idle');
  const busy = useRef(false);
  const press = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setStage('opening');
    open(file)
      .then(
        (outcome) => setStage(outcome === 'opened' ? 'idle' : outcome),
        () => setStage('failed'),
      )
      .finally(() => {
        busy.current = false;
      });
  }, [file, open]);
  return { stage, press };
}

/** A recording kept on this device, ready to be sent. */
export type StaffChatKeptVoice = Pick<ChatVoice, 'mediaId' | 'sha256' | 'mime' | 'sizeBytes'>;

/** What the device gives the chat for voice notes; without a microphone none is recorded. */
export interface StaffChatVoices {
  /** The microphone; absent where this device has none. */
  readonly recorder?: VoiceRecorder | undefined;
  /** Keeps a finished recording on the device; null when it could not be kept. */
  readonly keep?: ((clip: VoiceClip) => Promise<StaffChatKeptVoice | null>) | undefined;
  /** A voice note as a file to play, checked against what the message says of it. */
  readonly load: ThumbnailLoader;
  /** The platform's player. */
  readonly usePlayback: UseVoicePlayback;
}

/** One sound file being played: the platform's player behind a voice note's button. */
export interface VoicePlayback {
  readonly playing: boolean;
  /** How far it has played, 0 to 1. */
  readonly progress: number;
  readonly play: () => void;
  readonly pause: () => void;
}

/** The player for one file; null while there is no file yet. */
export type UseVoicePlayback = (uri: string | null) => VoicePlayback;

/**
 * The platform's one sound player. One for the whole app, so two voice notes never talk over each
 * other and a long conversation does not hold a player for every note in it.
 */
export interface VoiceDeck {
  /** Plays this file from where it stopped (from the start once it has ended), in place of any other. */
  play(uri: string): void;
  pause(): void;
  /** The file it holds, whether it plays, and how far it is, 0 to 1. */
  state(): VoiceDeckState;
  subscribe(listener: () => void): () => void;
}

/** A deck that can be hushed: what plays stops, and nothing starts until it is let go. */
export interface HushableVoiceDeck extends VoiceDeck {
  readonly hush: (hushed: boolean) => void;
}

/** The app's player, which it hushes while the screen is locked. */
export function hushable(deck: VoiceDeck): HushableVoiceDeck {
  let silent = false;
  return {
    play(uri) {
      if (!silent) deck.play(uri);
    },
    pause: () => deck.pause(),
    state: () => deck.state(),
    subscribe: (listener) => deck.subscribe(listener),
    hush(hushed) {
      silent = hushed;
      if (hushed) deck.pause();
    },
  };
}

export interface VoiceDeckState {
  readonly uri: string | null;
  readonly playing: boolean;
  readonly progress: number;
  /** It has just played to its end, not been stopped. */
  readonly ended: boolean;
}

/** Each voice note's own view of the one deck: it plays, or it is at rest. */
export function voicePlaybackOf(deck: VoiceDeck): UseVoicePlayback {
  return function useDeckPlayback(uri) {
    const state = useSyncExternalStore(deck.subscribe, deck.state, deck.state);
    const mine = uri !== null && state.uri === uri;
    const play = useCallback(() => {
      if (uri !== null) deck.play(uri);
    }, [uri]);
    const pause = useCallback(() => {
      if (deck.state().uri === uri) deck.pause();
    }, [uri]);
    return {
      playing: mine && state.playing,
      progress: mine ? state.progress : 0,
      play,
      pause,
    };
  };
}

/** A deck with no sound that only counts the seconds: the demo's, where no file is real. */
export function createSilentVoiceDeck(lengthMs: number): VoiceDeck {
  let state: VoiceDeckState = { uri: null, playing: false, progress: 0, ended: false };
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<() => void>();
  const put = (next: VoiceDeckState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const halt = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  return {
    play(uri) {
      halt();
      put({ uri, playing: true, progress: state.uri === uri ? state.progress : 0, ended: false });
      timer = setInterval(() => {
        const progress = state.progress + 100 / lengthMs;
        if (progress < 1) put({ ...state, progress });
        else {
          halt();
          put({ ...state, playing: false, progress: 0, ended: true });
        }
      }, 100);
    },
    pause() {
      halt();
      put({ ...state, playing: false });
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type StaffChatVoiceStage =
  /** Not asked for yet, or here and waiting. */
  | 'idle'
  /** Being fetched and checked. */
  | 'loading'
  | 'playing'
  | 'paused'
  /** Not on the server yet (its sender is still offline). */
  | 'unavailable'
  /** What arrived is not what the message named: never played. */
  | 'mismatch';

/**
 * One voice note's button: fetched and checked only once the person asks to hear it, then played
 * as soon as it is here.
 */
export function useStaffChatVoice(
  load: ThumbnailLoader,
  voice: ChatVoice,
  usePlayback: UseVoicePlayback,
): {
  readonly stage: StaffChatVoiceStage;
  readonly progress: number;
  readonly press: () => void;
} {
  const [wanted, setWanted] = useState(false);
  const state = useThumbnailState(
    load,
    wanted
      ? { kind: 'signed', mediaId: voice.mediaId, sha256: voice.sha256, mime: voice.mime }
      : null,
  );
  const uri = wanted && state.kind === 'ready' ? state.uri : null;
  const playback = usePlayback(uri);
  // The press that asked for the file is a press on play: it starts once the file is here.
  const startWhenHere = useRef(false);
  const play = playback.play;
  useEffect(() => {
    if (uri === null || !startWhenHere.current) return;
    startWhenHere.current = false;
    play();
  }, [play, uri]);

  const failed = wanted && (state.kind === 'unavailable' || state.kind === 'mismatch');
  // Said to be missing, it does not start by itself should it come in later.
  useEffect(() => {
    if (failed) startWhenHere.current = false;
  }, [failed]);
  const press = useCallback(() => {
    if (uri === null) {
      startWhenHere.current = true;
      // A press after a failure asks again: the ref is dropped and named anew.
      if (failed) {
        setWanted(false);
        setTimeout(() => setWanted(true), 0);
      } else {
        setWanted(true);
      }
      return;
    }
    if (playback.playing) playback.pause();
    else playback.play();
  }, [failed, playback, uri]);

  const stage: StaffChatVoiceStage = !wanted
    ? 'idle'
    : state.kind === 'loading'
      ? 'loading'
      : state.kind === 'unavailable' || state.kind === 'mismatch'
        ? state.kind
        : playback.playing
          ? 'playing'
          : playback.progress > 0
            ? 'paused'
            : 'idle';
  return { stage, progress: playback.progress, press };
}

/** One photo of a message, as far as it is on this device. */
export function useStaffChatPhoto(
  load: ThumbnailLoader,
  photo: ChatPhoto,
  /** The device that sent it is still uploading it: it is asked for again once that is done. */
  arriving = false,
): ThumbnailState {
  return useThumbnailState(
    load,
    {
      kind: 'signed',
      mediaId: photo.mediaId,
      sha256: photo.sha256,
      mime: photo.mime,
    },
    arriving,
  );
}

/** Every photo of one message, each as far as it is on this device (the viewer pages over them). */
export function useStaffChatPhotoStates(
  load: ThumbnailLoader,
  photos: readonly ChatPhoto[],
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
export type StaffChatPhotoSource = 'camera' | 'file' | 'video' | 'pdf' | 'card';

/** Someone who can be named in the open conversation. */
export interface StaffChatNamed {
  readonly userId: string;
  readonly name: string;
}

/** How names are found in what is typed; the device's chat model supplies it. */
export interface StaffChatNaming {
  choices(text: string): readonly StaffChatNamed[];
  finish(text: string, person: StaffChatNamed): string;
  named(text: string): string[];
}

/** A message being put together in one conversation, all but its words. */
interface StagedDraft {
  readonly replying: StaffChatTarget | null;
  readonly photos: readonly ChatPhoto[];
  readonly video: ChatVideo | null;
  readonly file: ChatDocument | null;
  readonly card: SearchHit | null;
  readonly announces: boolean;
}

const NOTHING_STAGED: StagedDraft = {
  replying: null,
  photos: [],
  video: null,
  file: null,
  card: null,
  announces: false,
};

/**
 * What was staged in each conversation when the person left it, for as long as they stay signed in.
 * Kept by the person's own controller, so nobody else is ever shown it.
 */
const stagedOf = new WeakMap<StaffChatRoomActions, Map<string, StagedDraft>>();

/** How long after the last letter a draft is kept. */
const DRAFT_KEEP_MS = 600;

export interface StaffChatRoom {
  /** The next message goes out as an announcement. */
  readonly announcing: boolean;
  /** Set or leave that; a no-op where the person may not announce here. */
  readonly announce: (on: boolean) => void;
  /** The people the "@" being typed could mean; none when no name is being typed. */
  readonly naming: readonly StaffChatNamed[];
  /** Finishes the name being typed as this person's. */
  readonly name: (person: StaffChatNamed) => void;
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly replying: StaffChatTarget | null;
  readonly editing: StaffChatTarget | null;
  readonly reply: (target: StaffChatTarget) => void;
  /** Puts the message's text in the field to change it. */
  readonly edit: (target: StaffChatTarget) => void;
  /** Leaves the answer or the rewrite; what was being written before a rewrite comes back. */
  readonly cancel: () => void;
  readonly canSend: boolean;
  readonly submit: () => void;
  /** The photos the next message goes out with, in order. */
  readonly photos: readonly ChatPhoto[];
  /** The video the next message goes out with; it then carries no photo. */
  readonly video: ChatVideo | null;
  /** The document the next message goes out with; it then carries nothing else. */
  readonly file: ChatDocument | null;
  /** The last document chosen was not taken: said under the field until the next try. */
  readonly fileTrouble: 'tooLarge' | 'notKept' | null;
  /** The record the next message goes out with as a card; it then carries nothing else. */
  readonly card: SearchHit | null;
  /** The person is choosing a record to send: the screen shows the search. */
  readonly pickingCard: boolean;
  readonly stageCard: (hit: SearchHit) => void;
  readonly closeCardPicker: () => void;
  readonly removeCard: () => void;
  /**
   * The sources something can be added from now: none while rewriting, once the message is full or
   * holds a video; a video only while it holds no photo.
   */
  readonly photoSources: readonly StaffChatPhotoSource[];
  readonly addPhoto: (source: StaffChatPhotoSource) => void;
  readonly removePhoto: (mediaId: string) => void;
  /** The last photo could not be taken in: said under the field until the next try. */
  readonly photoFailed: boolean;
  /** The voice note being recorded: its state, and start, finish (which sends it) and cancel. */
  readonly voice: Voice<'sent' | 'notKept'>;
  /** The microphone is offered now: nothing is typed, staged or being rewritten. */
  readonly canRecord: boolean;
  readonly older: StaffChatOlder;
  readonly loadOlder: () => void;
}

const NO_PHOTOS: readonly ChatPhoto[] = [];

const VOICE_LIMITS = { seconds: VOICE_NOTE_MAX_SECONDS, bytes: AUDIO_MAX_SIZE_BYTES };

export function useStaffChatRoom({
  actions,
  conversationId,
  draft,
  unread,
  lastSeq,
  seen,
  onSent,
  capture,
  pick,
  recordVideo,
  pickFile,
  canCard = false,
  canAnnounce = false,
  voices,
  naming,
}: {
  /** The person may send an announcement in this conversation. */
  readonly canAnnounce?: boolean | undefined;
  /** Naming people with "@"; absent where nobody can be named (a one-to-one chat). */
  readonly naming?: StaffChatNaming | undefined;
  readonly actions: StaffChatRoomActions;
  readonly conversationId: string;
  /** The words left in this conversation's field before, to go on with. */
  readonly draft: string;
  /** Messages here the person has not seen. */
  readonly unread: number;
  /** The place of the newest message here: one that comes while an earlier is marked is marked too. */
  readonly lastSeq: number;
  /**
   * The newest line is on show in front of the person now: what is unread counts as seen. Not while
   * the app is behind another window or the person has scrolled up from the end.
   */
  readonly seen: boolean;
  /** After a message is sent, so the screen can show its newest line. */
  readonly onSent?: (() => void) | undefined;
  /** The camera, and a picture from the device; absent where the device offers none. */
  readonly capture?: PhotoCapture | undefined;
  readonly pick?: PhotoCapture | undefined;
  /** The video recorder; absent where the device offers none. */
  readonly recordVideo?: StaffChatVideos['record'];
  /** The device's file chooser for a PDF; absent where the device offers none. */
  readonly pickFile?: StaffChatFiles['pick'];
  /** A record can be found to send as a card. */
  readonly canCard?: boolean | undefined;
  /** The microphone and the device's store for a recording; absent where there is none. */
  readonly voices?: Pick<StaffChatVoices, 'recorder' | 'keep'> | undefined;
}): StaffChatRoom {
  const [written, setWritten] = useState(draft);
  // A rewrite has its own words and leaves the message being put together as it was.
  const [editing, setEditing] = useState<StaffChatTarget | null>(null);
  const [rewritten, setRewritten] = useState('');
  const [start] = useState(() => stagedOf.get(actions)?.get(conversationId) ?? NOTHING_STAGED);
  const [replying, setReplying] = useState<StaffChatTarget | null>(start.replying);
  const [older, setOlder] = useState<StaffChatOlder>('idle');
  const [photos, setPhotos] = useState<readonly ChatPhoto[]>(start.photos);
  const [video, setVideo] = useState<ChatVideo | null>(start.video);
  const [file, setFile] = useState<ChatDocument | null>(start.file);
  const [fileTrouble, setFileTrouble] = useState<'tooLarge' | 'notKept' | null>(null);
  const [card, setCard] = useState<SearchHit | null>(start.card);
  const [pickingCard, setPickingCard] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [announces, setAnnounces] = useState(start.announces);
  // A rewrite is never turned into an announcement.
  const announcing = announces && canAnnounce && editing === null;

  const text = editing === null ? written : rewritten;
  const isEditing = editing !== null;
  // Until the person writes here, the field shows what was kept, which may be read a moment later.
  const touched = useRef(false);
  const write = useCallback((next: string | ((was: string) => string)) => {
    touched.current = true;
    setWritten(next);
  }, []);
  useEffect(() => {
    if (!touched.current) setWritten(draft);
  }, [draft]);
  const setText = useCallback(
    (next: string) => (isEditing ? setRewritten(next) : write(next)),
    [isEditing, write],
  );

  useEffect(() => {
    // The search for a record to send stands over the conversation.
    if (unread > 0 && seen && !pickingCard) actions.markRead(conversationId);
  }, [actions, conversationId, unread, lastSeq, seen, pickingCard]);

  useEffect(() => {
    const kept = stagedOf.get(actions) ?? new Map<string, StagedDraft>();
    stagedOf.set(
      actions,
      kept.set(conversationId, { replying, photos, video, file, card, announces }),
    );
  }, [actions, conversationId, replying, photos, video, file, card, announces]);
  // The words are kept shortly after the last letter, and at once on the way out.
  const writtenNow = useRef(written);
  writtenNow.current = written;
  useEffect(() => {
    if (!touched.current) return undefined;
    const timer = setTimeout(() => actions.setDraft(conversationId, written), DRAFT_KEEP_MS);
    return () => clearTimeout(timer);
  }, [actions, conversationId, written]);
  useEffect(
    () => () => {
      if (touched.current) actions.setDraft(conversationId, writtenNow.current);
    },
    [actions, conversationId],
  );

  const body = text.trim();
  // A rewrite changes the text only; a new message says something or shows something.
  const canSend =
    editing === null
      ? body !== '' || photos.length > 0 || video !== null || file !== null || card !== null
      : body !== '' && body !== editing.text.trim();

  const submit = useCallback(() => {
    if (!canSend) return;
    if (editing !== null) {
      actions.edit(editing.messageId, body);
      setEditing(null);
      return;
    }
    actions.send(
      conversationId,
      body,
      replying?.messageId ?? null,
      card !== null ? [] : file !== null ? [file] : video === null ? photos : [video],
      card === null ? null : sentCardOf(card),
      { mentions: naming?.named(body) ?? [], announcement: announcing },
    );
    write('');
    // At once: a restart right after sending must not bring back what was sent.
    actions.setDraft(conversationId, '');
    setReplying(null);
    setPhotos([]);
    setVideo(null);
    setFile(null);
    setCard(null);
    setFileTrouble(null);
    setPhotoFailed(false);
    setAnnounces(false);
    onSent?.();
  }, [
    actions,
    announcing,
    body,
    canSend,
    card,
    conversationId,
    editing,
    file,
    naming,
    onSent,
    photos,
    replying,
    video,
    write,
  ]);

  const full = photos.length >= CHAT_MEDIA_MAX;
  const photoSources: readonly StaffChatPhotoSource[] =
    editing !== null || full || video !== null || file !== null || card !== null
      ? []
      : [
          ...(capture === undefined ? [] : ['camera' as const]),
          ...(pick === undefined ? [] : ['file' as const]),
          ...(recordVideo === undefined || photos.length > 0 ? [] : ['video' as const]),
          ...(pickFile === undefined || photos.length > 0 ? [] : ['pdf' as const]),
          ...(!canCard || photos.length > 0 ? [] : ['card' as const]),
        ];
  const addPhoto = useCallback(
    (source: StaffChatPhotoSource) => {
      if (source === 'card') {
        setPickingCard(true);
        return;
      }
      if (source === 'pdf') {
        if (pickFile === undefined) return;
        setPhotoFailed(false);
        setFileTrouble(null);
        pickFile().then(
          (picked) => {
            if (picked === null) return;
            if (picked === 'tooLarge' || picked === 'notKept') setFileTrouble(picked);
            else setFile(picked);
          },
          () => setFileTrouble('notKept'),
        );
        return;
      }
      if (source === 'video') {
        if (recordVideo === undefined) return;
        setPhotoFailed(false);
        recordVideo().then(
          (captured) => {
            if (captured === null) return;
            const { mediaId, sha256, mime, sizeBytes } = captured.videoRef;
            setVideo({
              kind: 'video',
              mediaId,
              sha256,
              mime,
              sizeBytes,
              durationMs:
                captured.durationMs === null
                  ? null
                  : Math.min(Math.round(captured.durationMs), CHAT_VIDEO_MAX_SECONDS * 1000),
            });
          },
          () => setPhotoFailed(true),
        );
        return;
      }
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
    [capture, pick, pickFile, recordVideo],
  );
  const removePhoto = useCallback((mediaId: string) => {
    setPhotos((was) => was.filter((photo) => photo.mediaId !== mediaId));
    setVideo((was) => (was?.mediaId === mediaId ? null : was));
    setFile((was) => (was?.mediaId === mediaId ? null : was));
  }, []);

  // A voice note is sent as soon as the person finishes it, answering what they were answering.
  const keep = voices?.keep;
  const replyingRef = useRef(replying);
  replyingRef.current = replying;
  const sendVoice = useCallback(
    async (clip: VoiceClip, heldMs: number): Promise<'sent' | 'notKept'> => {
      const kept = await keep?.(clip).catch(() => null);
      if (kept === null || kept === undefined) return 'notKept';
      const durationMs = Math.min(Math.max(1, Math.round(heldMs)), VOICE_NOTE_MAX_SECONDS * 1000);
      actions.send(conversationId, '', replyingRef.current?.messageId ?? null, [
        { kind: 'audio', ...kept, durationMs },
      ]);
      // Told in the same step as the send, as a typed message is: the screen then draws the new
      // line already knowing it must keep the end on show.
      onSent?.();
      return 'sent';
    },
    [actions, conversationId, keep, onSent],
  );
  const voice = useVoice<'sent' | 'notKept'>({
    recorder: keep === undefined ? undefined : voices?.recorder,
    transcribe: sendVoice,
    // `useVoice` hands on words; a sent note has none, and the empty text says it went.
    textOf: (outcome) => (outcome === 'sent' ? '' : null),
    onText: () => setReplying(null),
    limits: VOICE_LIMITS,
  });
  // The microphone stands where the send button does, so it is offered only with nothing to send.
  const canRecord =
    voice.available &&
    editing === null &&
    body === '' &&
    photos.length === 0 &&
    video === null &&
    file === null &&
    card === null;

  const loadOlder = useCallback(() => {
    if (older === 'loading') return;
    setOlder('loading');
    void actions.loadOlder(conversationId).then((outcome) => {
      setOlder(outcome === 'offline' ? 'offline' : outcome === 'failed' ? 'failed' : 'idle');
    });
  }, [actions, conversationId, older]);

  return {
    announcing,
    announce: useCallback((on: boolean) => setAnnounces(on && canAnnounce), [canAnnounce]),
    // A rewrite keeps the names the message went out with, so none is offered there.
    naming: editing !== null || naming === undefined ? [] : naming.choices(text),
    name: useCallback(
      (person: StaffChatNamed) => write((was) => naming?.finish(was, person) ?? was),
      [naming, write],
    ),
    text,
    setText,
    replying: isEditing ? null : replying,
    editing,
    reply: useCallback((target: StaffChatTarget) => {
      setEditing(null);
      setReplying(target);
    }, []),
    edit: useCallback((target: StaffChatTarget) => {
      setEditing(target);
      setRewritten(target.text);
    }, []),
    cancel: useCallback(() => {
      if (isEditing) setEditing(null);
      else setReplying(null);
    }, [isEditing]),
    canSend,
    submit,
    photos: isEditing ? NO_PHOTOS : photos,
    video: isEditing ? null : video,
    file: isEditing ? null : file,
    fileTrouble,
    card: isEditing ? null : card,
    pickingCard,
    stageCard: useCallback((hit: SearchHit) => {
      setPickingCard(false);
      // Only a kind the chat carries is staged; the search offers no other.
      if (sentCardOf(hit) !== null) setCard(hit);
    }, []),
    closeCardPicker: useCallback(() => setPickingCard(false), []),
    removeCard: useCallback(() => setCard(null), []),
    photoSources,
    addPhoto,
    removePhoto,
    photoFailed,
    voice,
    canRecord,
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

/** When a task is due, as the form offers it: no day, or a day counted from today. */
export const STAFF_CHAT_TASK_DUE = [
  { key: 'none', days: null },
  { key: 'today', days: 0 },
  { key: 'tomorrow', days: 1 },
  { key: 'in3', days: 3 },
  { key: 'in7', days: 7 },
] as const;
export type StaffChatTaskDueKey = (typeof STAFF_CHAT_TASK_DUE)[number]['key'] | 'kept';

/** One choice of a due day: the store day it stands for, or null for none. */
export interface StaffChatTaskDue {
  readonly key: StaffChatTaskDueKey;
  readonly day: string | null;
}

/** The message being made a task, and the task it already is when it is being changed. */
export interface StaffChatTaskTarget {
  readonly messageId: string;
  readonly task: { readonly assigneeId: string; readonly dueDay: string | null } | null;
}

export interface StaffChatTaskForm {
  /** The message the form is open for; null while closed. */
  readonly target: StaffChatTaskTarget | null;
  readonly open: (target: StaffChatTaskTarget) => void;
  readonly close: () => void;
  readonly assigneeId: string | null;
  readonly setAssignee: (userId: string) => void;
  /** The days offered; a task's own other day stays among them, first. */
  readonly dues: readonly StaffChatTaskDue[];
  readonly due: StaffChatTaskDueKey;
  readonly setDue: (key: StaffChatTaskDueKey) => void;
  readonly canSave: boolean;
  /** Sends the task and closes the form. */
  readonly save: () => void;
}

const TASK_DAY_MS = 86_400_000;

/** The days a task can be due counted from `at`, with the one it has already first when it is another. */
function taskDues(at: number, held: string | null): readonly StaffChatTaskDue[] {
  const offered: StaffChatTaskDue[] = STAFF_CHAT_TASK_DUE.map((choice) => ({
    key: choice.key,
    day: choice.days === null ? null : storeDayOf(at + choice.days * TASK_DAY_MS),
  }));
  return offered.some((choice) => choice.day === held)
    ? offered
    : [{ key: 'kept', day: held }, ...offered];
}

/** Of the days offered, the one a task has. */
const dueOf = (dues: readonly StaffChatTaskDue[], held: string | null): StaffChatTaskDueKey =>
  dues.find((choice) => choice.day === held)?.key ?? 'none';

/**
 * The form that makes a message a task: one person it is for, and the day it is due or none.
 * `now` is read when the form opens, so "Besok" means the day after the person asked.
 */
export function useStaffChatTask({
  setTask,
  now,
}: {
  readonly setTask: (messageId: string, assigneeId: string, dueDay: string | null) => void;
  readonly now: () => number;
}): StaffChatTaskForm {
  const [form, setForm] = useState<{
    readonly target: StaffChatTaskTarget;
    readonly dues: readonly StaffChatTaskDue[];
    readonly assigneeId: string | null;
    readonly due: StaffChatTaskDueKey;
  } | null>(null);
  const open = useCallback(
    (target: StaffChatTaskTarget) => {
      const held = target.task?.dueDay ?? null;
      const dues = taskDues(now(), held);
      setForm({
        target,
        dues,
        assigneeId: target.task?.assigneeId ?? null,
        due: dueOf(dues, held),
      });
    },
    [now],
  );
  const close = useCallback(() => setForm(null), []);
  const canSave = form !== null && form.assigneeId !== null;
  return {
    target: form?.target ?? null,
    open,
    close,
    assigneeId: form?.assigneeId ?? null,
    setAssignee: useCallback(
      (userId: string) => setForm((was) => (was === null ? was : { ...was, assigneeId: userId })),
      [],
    ),
    dues: form?.dues ?? [],
    due: form?.due ?? 'none',
    setDue: useCallback(
      (key: StaffChatTaskDueKey) => setForm((was) => (was === null ? was : { ...was, due: key })),
      [],
    ),
    canSave,
    save: useCallback(() => {
      if (form === null || form.assigneeId === null) return;
      const day = form.dues.find((choice) => choice.key === form.due)?.day ?? null;
      setTask(form.target.messageId, form.assigneeId, day);
      setForm(null);
    }, [form, setTask]),
  };
}

/** What sending a task written for someone asks of the controller. */
export interface StaffTaskSender {
  openDirect(peerId: string): string;
  send: StaffChatRoomActions['send'];
  setTask(messageId: string, assigneeId: string, dueDay: string | null): void;
  remove(messageId: string): void;
}

/** A task as it was written for a colleague, before it is sent. */
export interface StaffTaskWritten {
  readonly assigneeId: string;
  readonly text: string;
  readonly dueDay: string | null;
}

/**
 * A task written for a colleague outside their chat (Tanya AI), sent there as a message made into a
 * task. `messageId` is the message it becomes, so sent twice it is still one; null for a new one,
 * kept in `sentId`. Its words and day can be changed first.
 */
export function useStaffTaskDraft(
  written: StaffTaskWritten,
  messageId: string | null,
  sender: StaffTaskSender,
  now: number,
) {
  const [sentId, setSentId] = useState(messageId);
  const [form, setForm] = useState<{ readonly text: string; readonly dueDay: string | null }>(
    written,
  );
  // What it held as its fields were opened, to go back to; null while they are closed.
  const [before, setBefore] = useState<typeof form | null>(null);
  // The day it opened with stays among those offered, whichever is chosen.
  const dues = taskDues(now, (before ?? form).dueDay);
  const text = form.text.trim();
  return {
    /** The message it became, or becomes. */
    sentId,
    text: form.text,
    dueDay: form.dueDay,
    setText: (next: string) => setForm((was) => ({ ...was, text: next })),
    dues,
    due: dueOf(dues, form.dueDay),
    setDue: (key: StaffChatTaskDueKey) => {
      const day = dues.find((choice) => choice.key === key)?.day ?? null;
      setForm((was) => ({ ...was, dueDay: day }));
    },
    editing: before !== null,
    /** Opens the fields, or goes back from them with nothing changed. */
    turn: () => {
      if (before !== null) setForm(before);
      setBefore(before === null ? form : null);
    },
    worded: text !== '',
    /** `takesOver`: the messages of the tasks it corrects, deleted as it goes. */
    send: (takesOver: readonly string[]) => {
      const id = sender.send(sender.openDirect(written.assigneeId), text, null, [], null, {
        messageId: messageId ?? undefined,
      });
      sender.setTask(id, written.assigneeId, form.dueDay);
      for (const earlier of takesOver) sender.remove(earlier);
      setSentId(id);
    },
  };
}
