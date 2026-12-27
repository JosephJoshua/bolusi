// The staff chat on any screen (product-scope.md, "Internal chat"): the device's chats as they
// change, and one open conversation's writing: the text being typed, the message it answers or
// rewrites, and the page of older messages being fetched. Phone and PC draw this; the rules live
// here once. Named apart from `chat.tsx`, which is a Tanya AI conversation.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import {
  AUDIO_MAX_SIZE_BYTES,
  CHAT_BODY_MAX,
  CHAT_CARD_KINDS,
  CHAT_CARD_TITLE_MAX,
  CHAT_MEDIA_MAX,
  CHAT_NOTHING_STAGED,
  CHAT_VIDEO_MAX_SECONDS,
  storeDayOf,
  type ChatDocument,
  VOICE_NOTE_MAX_SECONDS,
  type ChatAttachment,
  type ChatCard,
  type ChatCardKind,
  type ChatCardRef,
  type ChatSentCard,
  type ChatStaged,
  type ChatLocation,
  type ChatPhoto,
  type ChatPresence,
  type ChatVideo,
  type ChatVoice,
} from '@bolusi/schemas';

import { useLive } from './charts.js';
import type { SearchHit, SearchSource } from './everywhere.js';
import type { CapturedMedia, CapturedVideo, PhotoCapture } from './media.js';
import { recordPress, type RecordOpener } from './record-opener.js';
import type {
  StaffChatFileTrouble,
  StaffChatHandoff,
  StaffChatPickedVideo,
} from './staff-chat-media.js';
import {
  sortBrought,
  usePhotoIntake,
  type BroughtFile,
  type PhotoKeeper,
  type StaffChatPhotoNote,
} from './staff-chat-photos.js';
import { useThumbnailState, type ThumbnailLoader, type ThumbnailState } from './thumbnail.js';
import { useHeldVoice, type HeldVoice, type VoiceOutcome } from './voice-held.js';
import { nextVoiceRate, type VoiceRate, type VoiceTuning } from './voice-tuning.js';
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
      readonly location?: ChatLocation | undefined;
    },
  ): string;
  edit(messageId: string, body: string): void;
  /** The conversation's field, its words and what is with them, kept for when the person comes back. */
  setDraft(conversationId: string, text: string, staged: ChatStaged): void;
  /** Adds to what is with those words once the conversation's screen is left. */
  stage(conversationId: string, change: (was: ChatStaged) => Partial<ChatStaged>): void;
  /** The device has deleted the files that wait in the conversation's field. */
  filesGone(conversationId: string): boolean;
  markRead(conversationId: string): void;
  /** The person types here, or stopped; absent where nobody is told. */
  typing?(conversationId: string, typing: boolean): void;
  /** `far`: on the way to a message far back, so as much at once as the server gives. */
  loadOlder(conversationId: string, far?: boolean): Promise<string>;
}

/** What says who is there in an open conversation (the device's chat controller). */
export interface StaffChatPresenceActions {
  watchPresence(
    conversationId: string,
    listener: (presence: ChatPresence | null) => void,
  ): () => void;
}

/**
 * Who is there in the open conversation now; null while that is not known. `watching` is true while
 * the conversation is on show in front of the person: nothing is asked otherwise.
 */
export function useStaffChatPresence(
  actions: StaffChatPresenceActions,
  conversationId: string,
  watching: boolean,
): ChatPresence | null {
  const [seen, setSeen] = useState<{ of: string; presence: ChatPresence | null } | null>(null);
  useEffect(() => {
    if (!watching) return undefined;
    const stop = actions.watchPresence(conversationId, (presence) =>
      setSeen({ of: conversationId, presence }),
    );
    return () => {
      stop();
      setSeen(null);
    };
  }, [actions, conversationId, watching]);
  return seen?.of === conversationId ? seen.presence : null;
}

/** What tells the server whether the person has the app in front of them. */
export interface StaffChatActiveActions {
  setActive(active: boolean): void;
}

/** Says the person is here while `active`: the app in front, unlocked as them. */
export function useStaffChatActive(actions: StaffChatActiveActions | null, active: boolean): void {
  useEffect(() => {
    if (actions === null || !active) return undefined;
    actions.setActive(true);
    return () => actions.setActive(false);
  }, [actions, active]);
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
  /** Several pictures at once, at most so many; none when the person chose none. */
  readonly pickMany?: ((most: number) => Promise<readonly PhotoKeeper[]>) | undefined;
  /** Keeps a dropped or pasted picture as a chosen one is. */
  readonly keep?: ((picture: Blob) => Promise<CapturedMedia>) | undefined;
  /** A photo by what the message says of it, checked against that before it is shown. */
  readonly load: ThumbnailLoader;
}

/** What the device gives the chat for short videos; a part it lacks is absent and not offered. */
export interface StaffChatVideos {
  /** The in-app recorder, already told its title and how long a clip may run. */
  readonly record?: (() => Promise<CapturedVideo | null>) | undefined;
  /** Plays a sent video full screen. */
  readonly play: (video: ChatVideo, title: string) => void;
}

/** What choosing a document came to: the kept document, or why there is none. */
export type StaffChatPickedFile =
  ChatDocument | 'tooLarge' | 'notKept' | 'notAllowed' | 'notWhole' | null;

/** What the device gives the chat for files already on it, and for the sent ones; a part it lacks is absent and not offered. */
export interface StaffChatFiles {
  /** Lets the person choose a document and keeps it for sending; null when they chose none. */
  readonly pick?: (() => Promise<StaffChatPickedFile>) | undefined;
  /** Keeps a dropped or pasted document as a chosen one is. */
  readonly keep?: ((file: BroughtFile) => Promise<StaffChatPickedFile>) | undefined;
  /** Lets the person choose a clip already on the device and keeps it, or says why not. */
  readonly pickVideo?: (() => Promise<StaffChatPickedVideo>) | undefined;
  /** Keeps a dropped or pasted clip as a chosen one is. */
  readonly keepVideo?: ((clip: BroughtFile) => Promise<StaffChatPickedVideo>) | undefined;
  /** What opens, keeps and shares a sent photo, video or document here. */
  readonly handoff?: StaffChatHandoff | undefined;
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
  /** From where it stopped, or from `from` (0 to 1), playing or not. */
  readonly play: (from?: number) => void;
  readonly pause: () => void;
  /** Stops it and lets its file go. */
  readonly release?: (() => void) | undefined;
  /** How fast notes play on this device, and a press on to the next speed. */
  readonly speed?: { readonly rate: VoiceRate; readonly next: () => void } | undefined;
  /** Whether notes play at the ear; absent where the device cannot. */
  readonly ear?: { readonly on: boolean; readonly set: (on: boolean) => void } | undefined;
}

/** The player for one file, and how long it is known to run; null while there is no file yet. */
export type UseVoicePlayback = (uri: string | null, lengthMs?: number) => VoicePlayback;

/** How a file is played; without it, at the ordinary speed on the speaker. */
export interface VoicePlay {
  readonly rate?: number;
  readonly ear?: boolean;
  /** Where to play from, 0 to 1; from where it stopped when left out. */
  readonly from?: number | undefined;
  /** How long the file runs, for one that does not say so itself. */
  readonly lengthMs?: number | undefined;
}

/**
 * The platform's one sound player. One for the whole app, so two voice notes never talk over each
 * other and a long conversation does not hold a player for every note in it.
 */
export interface VoiceDeck {
  /**
   * Plays this file from where it stopped (from the start once it has ended), in place of any other.
   * Asked again of the file that plays, it goes on as it is now asked to.
   */
  play(uri: string, how?: VoicePlay): void;
  pause(): void;
  /** Stops, and lets go of what it holds of the file. */
  release?(): void;
  /** The file it holds, whether it plays, and how far it is, 0 to 1. */
  state(): VoiceDeckState;
  subscribe(listener: () => void): () => void;
}

/** A deck that can be hushed: what plays stops, and nothing starts until it is let go. */
export interface HushableVoiceDeck extends VoiceDeck {
  readonly hush: (hushed: boolean) => void;
  /**
   * This recorder, before which the deck falls silent: what plays stops first, and nothing starts
   * while it records, so no note is heard in the recording and none moves the phone's sound.
   */
  readonly quietFor: (recorder: VoiceRecorder) => VoiceRecorder;
}

/** The app's player, which it hushes while the screen is locked and while someone records. */
export function hushable(deck: VoiceDeck): HushableVoiceDeck {
  let silent = false;
  let recording = false;
  const over = (): void => {
    recording = false;
  };
  return {
    play(uri, how) {
      if (!silent && !recording) deck.play(uri, how);
    },
    pause: () => deck.pause(),
    release: () => (deck.release ?? deck.pause)(),
    state: () => deck.state(),
    subscribe: (listener) => deck.subscribe(listener),
    hush(hushed) {
      silent = hushed;
      if (hushed) deck.pause();
    },
    quietFor: (recorder) => ({
      async start() {
        recording = true;
        deck.pause();
        let started: Awaited<ReturnType<VoiceRecorder['start']>> = 'unavailable';
        try {
          started = await recorder.start();
        } finally {
          if (started !== 'recording') over();
        }
        return started;
      },
      stop: () => recorder.stop().finally(over),
      cancel() {
        recorder.cancel();
        over();
      },
      level: () => recorder.level(),
      recordedMs: recorder.recordedMs,
    }),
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
export function voicePlaybackOf(deck: VoiceDeck, tuning?: VoiceTuning): UseVoicePlayback {
  const untuned = { rate: 1, ear: null } as const;
  const noTuning = (): (() => void) => () => undefined;
  const tuned = tuning?.state ?? ((): typeof untuned => untuned);
  return function useDeckPlayback(uri, lengthMs) {
    const state = useSyncExternalStore(deck.subscribe, deck.state, deck.state);
    const { rate, ear } = useSyncExternalStore(tuning?.subscribe ?? noTuning, tuned, tuned);
    const mine = uri !== null && state.uri === uri;
    const play = useCallback(
      (from?: number) => {
        if (uri === null) return;
        const { rate: speed, ear: atEar } = tuned();
        deck.play(uri, { rate: speed, ear: atEar === true, from, lengthMs });
      },
      [lengthMs, uri],
    );
    const pause = useCallback(() => {
      if (deck.state().uri === uri) deck.pause();
    }, [uri]);
    // What is changed while a note plays is heard at once.
    const again = useCallback(() => {
      const now = deck.state();
      if (now.playing && now.uri === uri) play();
    }, [play, uri]);
    return {
      playing: mine && state.playing,
      progress: mine ? state.progress : 0,
      play,
      pause,
      release: useCallback(() => {
        if (uri !== null && deck.state().uri === uri) (deck.release ?? deck.pause)();
      }, [uri]),
      speed:
        tuning === undefined
          ? undefined
          : {
              rate,
              next: () => {
                tuning.setRate(nextVoiceRate(rate));
                again();
              },
            },
      ear:
        tuning === undefined || ear === null
          ? undefined
          : {
              on: ear,
              set: (on) => {
                tuning.setEar(on);
                again();
              },
            },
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
    play(uri, how) {
      halt();
      const progress = how?.from ?? (state.uri === uri ? state.progress : 0);
      put({ uri, playing: true, progress, ended: false });
      const step = (100 * (how?.rate ?? 1)) / (how?.lengthMs ?? lengthMs);
      timer = setInterval(() => {
        const progress = state.progress + step;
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
  /** Goes to this place, 0 to 1: at once while it plays, else where the next play starts. */
  readonly seek: (to: number) => void;
} & Pick<VoicePlayback, 'speed' | 'ear'> {
  const [wanted, setWanted] = useState(false);
  // The place chosen on the line while the note is still, until it plays from there.
  const [place, setPlace] = useState<number | null>(null);
  const placeRef = useRef(place);
  placeRef.current = place;
  const state = useThumbnailState(
    load,
    wanted
      ? { kind: 'signed', mediaId: voice.mediaId, sha256: voice.sha256, mime: voice.mime }
      : null,
  );
  const uri = wanted && state.kind === 'ready' ? state.uri : null;
  const playback = usePlayback(uri, voice.durationMs);
  const playFrom = playback.play;
  const play = useCallback(() => {
    playFrom(placeRef.current ?? undefined);
    setPlace(null);
  }, [playFrom]);
  // The press that asked for the file is a press on play: it starts once the file is here.
  const startWhenHere = useRef(false);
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
    else play();
  }, [failed, play, playback, uri]);
  const seek = useCallback(
    (to: number) => {
      const at = Math.min(1, Math.max(0, to));
      if (playback.playing) playFrom(at);
      else setPlace(at);
    },
    [playFrom, playback.playing],
  );
  const progress = place ?? playback.progress;

  const stage: StaffChatVoiceStage = !wanted
    ? 'idle'
    : state.kind === 'loading'
      ? 'loading'
      : state.kind === 'unavailable' || state.kind === 'mismatch'
        ? state.kind
        : playback.playing
          ? 'playing'
          : progress > 0
            ? 'paused'
            : 'idle';
  return { stage, progress, press, seek, speed: playback.speed, ear: playback.ear };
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

/** Where something for a message comes from; `file` and `savedVideo` are already on the device. */
export type StaffChatPhotoSource =
  'camera' | 'file' | 'video' | 'savedVideo' | 'pdf' | 'card' | 'location';

/** Someone who can be named in the open conversation. */
export interface StaffChatNamed {
  readonly userId: string;
  readonly name: string;
  /** What tells them apart from someone else of the same name; null when nobody else has it. */
  readonly about?: string | null;
}

/** How names are found in what is typed; the device's chat model supplies it. */
export interface StaffChatNaming {
  choices(text: string): readonly StaffChatNamed[];
  finish(text: string, person: StaffChatNamed): string;
  /** `picked`: those chosen for these words, oldest first. */
  named(text: string, picked: readonly StaffChatNamed[]): string[];
}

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
  /** More was typed or pasted than a message holds, and the rest left out; until the next letter. */
  readonly tooLong: boolean;
  readonly canSend: boolean;
  readonly submit: () => void;
  /** The photos the next message goes out with, in order. */
  readonly photos: readonly ChatPhoto[];
  /** The video the next message goes out with; it then carries no photo. */
  readonly video: ChatVideo | null;
  /** The document the next message goes out with; it then carries nothing else. */
  readonly file: ChatDocument | null;
  /** The last document or saved video chosen was not taken: said under the field until the next try. */
  readonly fileTrouble: StaffChatFileTrouble | null;
  /** The record the next message goes out with as a card; it then carries nothing else. */
  readonly card: ChatSentCard | null;
  /** The person is choosing a record to send: the screen shows the search. */
  readonly pickingCard: boolean;
  readonly stageCard: (hit: SearchHit) => void;
  readonly closeCardPicker: () => void;
  readonly removeCard: () => void;
  /** The person is about to send where they are: the screen shows the place and asks. */
  readonly locating: boolean;
  readonly closeLocation: () => void;
  /** Sends the place at once, answering what they were answering; the words in the field stay. */
  readonly sendLocation: (place: ChatLocation) => void;
  /**
   * The sources something can be added from now: none while rewriting, once the message is full or
   * holds a video; a video only while it holds no photo.
   */
  readonly photoSources: readonly StaffChatPhotoSource[];
  readonly addPhoto: (source: StaffChatPhotoSource) => void;
  readonly removePhoto: (mediaId: string) => void;
  /** The last photo could not be taken in: said under the field until the next try. */
  readonly photoFailed: boolean;
  /** Photos are still being kept: the message is sent once they are here. */
  readonly photosComing: boolean;
  /** Why not all that was chosen, dropped or pasted is here: said under the field until the next try. */
  readonly photoNote: StaffChatPhotoNote | null;
  /** Whether a file dropped or pasted now is taken; null where this device takes none. */
  readonly bringing: 'open' | 'most' | 'blocked' | null;
  /** Takes in files dropped or pasted into the conversation. */
  readonly bring: (files: readonly BroughtFile[]) => void;
  /**
   * The voice note being recorded: its state, and start, finish (which sends it) and cancel. Busy
   * too while a finished one is `held`.
   */
  readonly voice: Voice<VoiceOutcome>;
  /** Finishes the recording to hear it first: it waits as `held`. */
  readonly listenFirst: () => void;
  readonly held: HeldVoice | null;
  /** The microphone is offered now: nothing is typed, staged or being rewritten. */
  readonly canRecord: boolean;
  readonly older: StaffChatOlder;
  readonly loadOlder: () => void;
  /** The same on the way to one message, in the biggest pages. */
  readonly seekOlder: () => void;
}

const NO_PHOTOS: readonly ChatPhoto[] = [];

const VOICE_LIMITS = { seconds: VOICE_NOTE_MAX_SECONDS, bytes: AUDIO_MAX_SIZE_BYTES };

/**
 * What a field holds after `typed` came over `was`: a message's length at most. What goes over it is
 * left out of what was just added, never cut from the words that were there.
 */
function fitMessage(was: string, typed: string): string {
  const over = typed.length - CHAT_BODY_MAX;
  if (over <= 0) return typed;
  let start = 0;
  while (start < was.length && was[start] === typed[start]) start += 1;
  let end = 0;
  while (end < was.length - start && was.at(-1 - end) === typed.at(-1 - end)) end += 1;
  let cut = Math.max(start, typed.length - end - over);
  // Never between the two halves of one character.
  if (/[\uD800-\uDBFF]/.test(typed.charAt(cut - 1))) cut -= 1;
  return `${typed.slice(0, cut)}${typed.slice(typed.length - end)}`.slice(0, CHAT_BODY_MAX);
}

export function useStaffChatRoom({
  actions,
  conversationId,
  draft,
  staged: kept = CHAT_NOTHING_STAGED,
  filesGone = false,
  unread,
  marked = false,
  lastSeq,
  seen,
  here = true,
  onSent,
  capture,
  pick,
  pickMany,
  keepPhoto,
  recordVideo,
  pickVideo,
  keepVideo,
  pickFile,
  keepFile,
  canCard = false,
  canLocate = false,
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
  /** What was with those words. */
  readonly staged?: ChatStaged | undefined;
  /** The files that were with them are no longer on the device. */
  readonly filesGone?: boolean | undefined;
  /** Messages here the person has not seen. */
  readonly unread: number;
  /** The conversation is marked unread: opening it takes the mark away, once. */
  readonly marked?: boolean | undefined;
  /** The place of the newest message here: one that comes while an earlier is marked is marked too. */
  readonly lastSeq: number;
  /**
   * The newest line is on show in front of the person now: what is unread counts as seen. Not while
   * the app is behind another window or the person has scrolled up from the end.
   */
  readonly seen: boolean;
  /**
   * The person has the conversation in front of them, on a device with a connection: only then is
   * their typing told, and it is taken back the moment this ends.
   */
  readonly here?: boolean | undefined;
  /** After a message is sent, so the screen can show its newest line. */
  readonly onSent?: (() => void) | undefined;
  /** The camera, and a picture from the device; absent where the device offers none. */
  readonly capture?: PhotoCapture | undefined;
  readonly pick?: PhotoCapture | undefined;
  readonly pickMany?: StaffChatPhotos['pickMany'];
  /** Keeps a dropped or pasted picture; absent where nothing is dropped. */
  readonly keepPhoto?: StaffChatPhotos['keep'];
  /** The video recorder; absent where the device offers none. */
  readonly recordVideo?: StaffChatVideos['record'];
  /** The device's chooser for a saved clip, and what keeps a dropped one. */
  readonly pickVideo?: StaffChatFiles['pickVideo'];
  readonly keepVideo?: StaffChatFiles['keepVideo'];
  /** The device's file chooser for a document; absent where the device offers none. */
  readonly pickFile?: StaffChatFiles['pick'];
  /** Keeps a dropped or pasted document; absent where nothing is dropped. */
  readonly keepFile?: StaffChatFiles['keep'];
  /** A record can be found to send as a card. */
  readonly canCard?: boolean | undefined;
  /** The device can say where it is. */
  readonly canLocate?: boolean | undefined;
  /** The microphone and the device's store for a recording; absent where there is none. */
  readonly voices?: Pick<StaffChatVoices, 'recorder' | 'keep'> | undefined;
}): StaffChatRoom {
  const [written, setWritten] = useState(draft);
  const [staged, setStaged] = useState(kept);
  const { replying, photos, video, file, card, announces } = staged;
  // A rewrite has its own words and leaves the message being put together as it was.
  const [rewritten, setRewritten] = useState(kept.editing?.words ?? '');
  const editing: StaffChatTarget | null = staged.editing;
  // Until the person changes it, what is staged follows what was kept, as the words do.
  const stagedHere = useRef(filesGone);
  const live = useLive();
  const stage = useCallback(
    (change: Partial<ChatStaged> | ((was: ChatStaged) => Partial<ChatStaged>)) => {
      const changed = typeof change === 'function' ? change : () => change;
      // A photo or file that is ready only after the conversation was left waits in its field.
      if (!live.current) {
        actions.stage(conversationId, changed);
        return;
      }
      stagedHere.current = true;
      setStaged((was) => ({ ...was, ...changed(was) }));
    },
    [actions, conversationId, live],
  );
  const [older, setOlder] = useState<StaffChatOlder>('idle');
  const [fileTrouble, setFileTrouble] = useState<StaffChatFileTrouble | null>(null);
  const [pickingCard, setPickingCard] = useState(false);
  const [locating, setLocating] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [photoNote, setPhotoNote] = useState<StaffChatPhotoNote | null>(filesGone ? 'gone' : null);
  const [tooLong, setTooLong] = useState(false);
  const intake = usePhotoIntake(
    photos.length,
    useCallback(
      ({ mediaRef }: CapturedMedia) => {
        const { mediaId, sha256, mime, sizeBytes } = mediaRef;
        stage((was) =>
          was.photos.length >= CHAT_MEDIA_MAX ||
          was.photos.some((photo) => photo.mediaId === mediaId)
            ? {}
            : { photos: [...was.photos, { kind: 'image', mediaId, sha256, mime, sizeBytes }] },
        );
      },
      [stage],
    ),
    useCallback(() => setPhotoFailed(true), []),
  );
  const { take: takePhotos, room: photosRoom, waitFor } = intake;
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
  const textNow = useRef(text);
  textNow.current = text;
  const setText = useCallback(
    (typed: string) => {
      const next = fitMessage(textNow.current, typed);
      setTooLong(next !== typed);
      if (isEditing) {
        setRewritten(next);
        return;
      }
      write(next);
      if (here) actions.typing?.(conversationId, next.trim() !== '');
    },
    [actions, conversationId, here, isEditing, write],
  );
  useEffect(() => {
    if (!here) return undefined;
    return () => actions.typing?.(conversationId, false);
  }, [actions, conversationId, here]);

  const opened = useRef(false);
  useEffect(() => {
    // The search for a record to send stands over the conversation.
    if (!seen || pickingCard || locating) return;
    // A mark made while the conversation is open stays until it is opened again.
    if (unread > 0 || (marked && !opened.current)) actions.markRead(conversationId);
    opened.current = true;
  }, [actions, conversationId, unread, marked, lastSeq, seen, pickingCard, locating]);

  // The field is kept at once when something is added to it or taken out, shortly after the last
  // letter, and on the way out.
  const fieldNow = useRef({ written, staged });
  fieldNow.current = {
    written,
    staged:
      staged.editing === null
        ? staged
        : { ...staged, editing: { ...staged.editing, words: rewritten } },
  };
  // What was with the words when this screen last read or kept them.
  const agreed = useRef(kept);
  const keepField = useCallback(() => {
    if (!touched.current && !stagedHere.current) return;
    agreed.current = fieldNow.current.staged;
    actions.setDraft(conversationId, fieldNow.current.written, fieldNow.current.staged);
  }, [actions, conversationId]);
  useEffect(() => {
    if (!stagedHere.current) {
      agreed.current = kept;
      setStaged(kept);
      setRewritten(kept.editing?.words ?? '');
      return;
    }
    // Something added since came from outside: it was still being made ready when the conversation
    // was left, and opened again.
    const before = agreed.current;
    const late = kept.photos.filter(
      (photo) => !before.photos.some(({ mediaId }) => mediaId === photo.mediaId),
    );
    const lateVideo = kept.video?.mediaId === before.video?.mediaId ? null : kept.video;
    const lateFile = kept.file?.mediaId === before.file?.mediaId ? null : kept.file;
    if (late.length === 0 && lateVideo === null && lateFile === null) return;
    const now = fieldNow.current.staged;
    const alone = now.video !== null || now.file !== null || now.card !== null;
    if (alone || (late.length === 0 && now.photos.length > 0)) {
      setPhotoNote('blocked');
      stage({});
    } else if (late.length > 0) {
      stage((was) => ({ photos: [...was.photos, ...late].slice(0, CHAT_MEDIA_MAX) }));
    } else stage({ video: lateVideo, file: lateFile });
  }, [kept, stage]);
  const dropFiles = useCallback(() => {
    stage({ photos: [], video: null, file: null, filedAt: null });
    setPhotoNote('gone');
  }, [stage]);
  // Their day can end while the conversation stays open.
  useEffect(() => {
    if (filesGone) dropFiles();
  }, [filesGone, dropFiles]);
  useEffect(keepField, [keepField, staged]);
  useEffect(() => {
    const timer = setTimeout(keepField, DRAFT_KEEP_MS);
    return () => clearTimeout(timer);
  }, [keepField, written, rewritten]);
  useEffect(() => keepField, [keepField]);

  const body = text.trim();
  // A rewrite changes the text only; a new message says something or shows something.
  const canSend =
    editing === null
      ? !intake.busy &&
        (body !== '' || photos.length > 0 || video !== null || file !== null || card !== null)
      : body !== '' && body !== editing.text.trim();

  const submit = useCallback(() => {
    if (!canSend) return;
    if (editing !== null) {
      actions.edit(editing.messageId, body);
      stage({ editing: null });
      return;
    }
    if (actions.filesGone(conversationId)) {
      dropFiles();
      return;
    }
    actions.send(
      conversationId,
      body,
      replying?.messageId ?? null,
      card !== null ? [] : file !== null ? [file] : video === null ? photos : [video],
      card,
      { mentions: naming?.named(body, staged.named) ?? [], announcement: announcing },
    );
    write('');
    // At once: a restart right after sending must not bring back what was sent.
    actions.setDraft(conversationId, '', CHAT_NOTHING_STAGED);
    stage(CHAT_NOTHING_STAGED);
    setTooLong(false);
    setFileTrouble(null);
    setPhotoFailed(false);
    setPhotoNote(null);
    onSent?.();
  }, [
    actions,
    announcing,
    body,
    canSend,
    card,
    conversationId,
    dropFiles,
    editing,
    file,
    naming,
    onSent,
    photos,
    replying,
    stage,
    staged.named,
    video,
    write,
  ]);

  const full = photos.length >= CHAT_MEDIA_MAX;
  const holdsPhotos = photos.length > 0 || intake.busy;
  const noPhotos = editing !== null || video !== null || file !== null || card !== null;
  const photoSources: readonly StaffChatPhotoSource[] =
    noPhotos || full
      ? []
      : [
          ...(capture === undefined ? [] : ['camera' as const]),
          ...(pick === undefined ? [] : ['file' as const]),
          ...(recordVideo === undefined || holdsPhotos ? [] : ['video' as const]),
          ...(pickVideo === undefined || holdsPhotos ? [] : ['savedVideo' as const]),
          ...(pickFile === undefined || holdsPhotos ? [] : ['pdf' as const]),
          ...(!canCard || holdsPhotos ? [] : ['card' as const]),
          ...(!canLocate || holdsPhotos ? [] : ['location' as const]),
        ];
  const stageFile = useCallback(
    (kept: Promise<StaffChatPickedFile>) => {
      setPhotoFailed(false);
      setFileTrouble(null);
      return kept.then(
        (picked) => {
          if (picked === null) return;
          if (typeof picked === 'string') setFileTrouble(picked);
          else stage({ file: picked });
        },
        () => setFileTrouble('notKept'),
      );
    },
    [stage],
  );
  const stageVideo = useCallback(
    (kept: Promise<StaffChatPickedVideo>) => {
      setPhotoFailed(false);
      setFileTrouble(null);
      return kept.then(
        (picked) => {
          if (picked === null) return;
          if (typeof picked === 'string') setFileTrouble(picked);
          else stage({ video: picked });
        },
        () => setFileTrouble('videoNotKept'),
      );
    },
    [stage],
  );
  const addPhoto = useCallback(
    (source: StaffChatPhotoSource) => {
      setPhotoNote(null);
      if (source === 'card') {
        setPickingCard(true);
        return;
      }
      if (source === 'location') {
        setLocating(true);
        return;
      }
      if (source === 'savedVideo') {
        // A long clip takes a while to keep, and the message waits for it.
        if (pickVideo !== undefined) waitFor(stageVideo(pickVideo()));
        return;
      }
      if (source === 'pdf') {
        if (pickFile === undefined) return;
        waitFor(stageFile(pickFile()));
        return;
      }
      if (source === 'video') {
        if (recordVideo === undefined) return;
        setPhotoFailed(false);
        recordVideo().then(
          (captured) => {
            if (captured === null) return;
            const { mediaId, sha256, mime, sizeBytes } = captured.videoRef;
            stage({
              video: {
                kind: 'video',
                mediaId,
                sha256,
                mime,
                sizeBytes,
                durationMs:
                  captured.durationMs === null
                    ? null
                    : Math.min(Math.round(captured.durationMs), CHAT_VIDEO_MAX_SECONDS * 1000),
              },
            });
          },
          () => setPhotoFailed(true),
        );
        return;
      }
      setPhotoFailed(false);
      const keep = (keepers: readonly PhotoKeeper[]): void => {
        if (!takePhotos(keepers)) setPhotoNote('most');
      };
      const failed = (): void => setPhotoFailed(true);
      if (source === 'file' && pickMany !== undefined) {
        pickMany(photosRoom()).then(keep, failed);
        return;
      }
      const take = source === 'camera' ? capture : pick;
      take?.().then(
        (captured) => (captured === null ? undefined : keep([() => Promise.resolve(captured)])),
        failed,
      );
    },
    [
      capture,
      photosRoom,
      pick,
      pickFile,
      pickMany,
      pickVideo,
      recordVideo,
      stage,
      stageFile,
      stageVideo,
      takePhotos,
      waitFor,
    ],
  );
  const removePhoto = useCallback(
    (mediaId: string) => {
      setPhotoNote(null);
      stage((was) => ({
        photos: was.photos.filter((photo) => photo.mediaId !== mediaId),
        video: was.video?.mediaId === mediaId ? null : was.video,
        file: was.file?.mediaId === mediaId ? null : was.file,
      }));
    },
    [stage],
  );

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
  const recorder = keep === undefined ? undefined : voices?.recorder;
  const voiceSent = useCallback(() => stage({ replying: null }), [stage]);
  const { held, hold, take } = useHeldVoice({ recorder, send: sendVoice, onSent: voiceSent });
  // One that reaches the longest was not sent by anybody: it waits to be heard, sent or thrown away.
  const holdLongest = useCallback(() => hold(true), [hold]);
  const recording = useVoice<VoiceOutcome>({
    recorder,
    transcribe: take,
    // `useVoice` hands on words: here, what became of the note.
    textOf: (outcome) => (outcome === 'notKept' ? null : outcome),
    onText: (outcome) => {
      if (outcome === 'sent') voiceSent();
    },
    limits: VOICE_LIMITS,
    onLongest: holdLongest,
  });
  const voice = {
    ...recording,
    busy: recording.busy || held !== null,
    start: () => {
      hold(false);
      recording.start();
    },
  };
  const finishRecording = recording.finish;
  const listenFirst = useCallback(() => {
    hold(true);
    finishRecording();
  }, [finishRecording, hold]);
  // The microphone stands where the send button does, so it is offered only with nothing to send.
  const canRecord =
    voice.available &&
    editing === null &&
    body === '' &&
    photos.length === 0 &&
    !intake.busy &&
    video === null &&
    file === null &&
    card === null;

  const bringing =
    keepPhoto === undefined
      ? null
      : noPhotos || voice.busy || pickingCard || locating
        ? 'blocked'
        : full
          ? 'most'
          : 'open';
  const bring = useCallback(
    (files: readonly BroughtFile[]) => {
      if (keepPhoto === undefined || files.length === 0) return;
      setPhotoFailed(false);
      setFileTrouble(null);
      if (bringing !== 'open') {
        setPhotoNote(bringing);
        return;
      }
      const { pictures, videos, documents, others } = sortBrought(files);
      // One video or one document to a message, by itself.
      const [one, ...more] = [...videos, ...documents];
      const tooMany = !takePhotos(pictures.map((picture) => () => keepPhoto(picture)));
      const alone = more.length === 0 && !holdsPhotos;
      const video = one !== undefined && videos.includes(one);
      const keeper = video ? keepVideo : keepFile;
      if (tooMany) setPhotoNote('most');
      else if (others > 0 || (one !== undefined && keeper === undefined)) {
        setPhotoNote('notPhoto');
      } else if (one !== undefined && (!alone || pictures.length > 0)) setPhotoNote('oneFile');
      else {
        setPhotoNote(null);
        if (one === undefined) return;
        if (video && keepVideo !== undefined) waitFor(stageVideo(keepVideo(one)));
        else if (keepFile !== undefined) waitFor(stageFile(keepFile(one)));
      }
    },
    [
      bringing,
      holdsPhotos,
      keepFile,
      keepPhoto,
      keepVideo,
      stageFile,
      stageVideo,
      takePhotos,
      waitFor,
    ],
  );

  const askOlder = useCallback(
    (far: boolean) => {
      if (older === 'loading') return;
      setOlder('loading');
      void actions.loadOlder(conversationId, far).then((outcome) => {
        // Any other answer brings nothing if asked again at once: whoever waits for a page stops.
        setOlder(
          outcome === 'loaded' || outcome === 'none'
            ? 'idle'
            : outcome === 'offline'
              ? 'offline'
              : 'failed',
        );
      });
    },
    [actions, conversationId, older],
  );
  const loadOlder = useCallback(() => askOlder(false), [askOlder]);
  const seekOlder = useCallback(() => askOlder(true), [askOlder]);

  return {
    announcing,
    announce: useCallback(
      (on: boolean) => stage({ announces: on && canAnnounce }),
      [canAnnounce, stage],
    ),
    // A rewrite keeps the names the message went out with, so none is offered there.
    naming: editing !== null || naming === undefined ? [] : naming.choices(text),
    name: useCallback(
      (person: StaffChatNamed) => {
        write((was) => naming?.finish(was, person) ?? was);
        const { userId, name } = person;
        stage((was) => ({ named: [...was.named, { userId, name }] }));
      },
      [naming, stage, write],
    ),
    text,
    setText,
    replying: isEditing ? null : replying,
    editing,
    reply: useCallback(
      (target: StaffChatTarget) => {
        stage({ editing: null, replying: target });
      },
      [stage],
    ),
    edit: useCallback(
      (target: StaffChatTarget) => {
        stage({ editing: { ...target, words: target.text } });
        setRewritten(target.text);
      },
      [stage],
    ),
    cancel: useCallback(() => {
      stage(isEditing ? { editing: null } : { replying: null });
    }, [isEditing, stage]),
    tooLong,
    canSend,
    submit,
    photos: isEditing ? NO_PHOTOS : photos,
    video: isEditing ? null : video,
    file: isEditing ? null : file,
    fileTrouble,
    card: isEditing ? null : card,
    pickingCard,
    stageCard: useCallback(
      (hit: SearchHit) => {
        setPickingCard(false);
        // Only a kind the chat carries is staged; the search offers no other.
        const card = sentCardOf(hit);
        if (card !== null) stage({ card });
      },
      [stage],
    ),
    closeCardPicker: useCallback(() => setPickingCard(false), []),
    removeCard: useCallback(() => stage({ card: null }), [stage]),
    locating,
    closeLocation: useCallback(() => setLocating(false), []),
    sendLocation: useCallback(
      (place: ChatLocation) => {
        setLocating(false);
        actions.send(conversationId, '', replyingRef.current?.messageId ?? null, [], null, {
          location: place,
        });
        stage({ replying: null });
        onSent?.();
      },
      [actions, conversationId, onSent, stage],
    ),
    photoSources,
    addPhoto,
    removePhoto,
    photoFailed,
    photosComing: intake.busy,
    photoNote,
    bringing,
    bring,
    voice,
    listenFirst,
    held,
    canRecord,
    older,
    loadOlder,
    seekOlder,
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
  begun = NOBODY,
  onDone,
}: {
  /** Those ticked before, where the same choice is taken up again. */
  readonly begun?: ReadonlySet<string> | undefined;
  /** A new group: it needs a name. */
  readonly named: boolean;
  /** How many people can still be chosen. */
  readonly room: number;
  readonly onDone: (title: string, userIds: readonly string[]) => void;
}): StaffChatPicker {
  const [query, setQuery] = useState('');
  const [title, setTitleText] = useState('');
  const [chosen, setChosen] = useState(begun);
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
