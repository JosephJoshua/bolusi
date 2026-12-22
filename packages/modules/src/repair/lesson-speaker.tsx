/** Says a lesson aloud, for whoever does not read well: the same for the phone and the PC. */
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';

import type { VoiceDeck } from '../screen-kit/staff-chat.js';
import { tn } from './i18n.js';
import { recordingOf, type LessonLine } from './lesson-voice.js';

/** The recordings the app ships, and what plays them. */
export interface LessonVoice {
  readonly deck: VoiceDeck;
  /** Where a recording is; undefined where there is none, as in English. */
  readonly fileOf: (recording: string) => Promise<string> | undefined;
}

/** `none`: nothing here can be said. `quiet`: the person turned the voice off. */
export type LessonSpeakerState = 'none' | 'ready' | 'speaking' | 'quiet';

export interface LessonSpeaker {
  /** Says these one after another in place of what was said before, unless turned off. */
  readonly say: (recordings: readonly string[]) => void;
  /** Speaking, it stops and stays off; else it says the sentence again, and is on from then. */
  readonly press: () => void;
  readonly state: () => LessonSpeakerState;
  readonly subscribe: (listener: () => void) => () => void;
}

/** A sentence is said once the page under it has come to rest. */
const SETTLE_MS = 300;

export function createLessonSpeaker({ deck, fileOf }: LessonVoice): LessonSpeaker {
  let files: readonly Promise<string>[] = [];
  let on = true;
  let state: LessonSpeakerState = 'none';
  /** Tells what is asked now from a file that arrives late for what was asked before. */
  let turn = 0;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let playing: { readonly uri: string; readonly then: () => void } | null = null;
  const listeners = new Set<() => void>();
  const put = (next: LessonSpeakerState): void => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };
  const rest = (): void => put(files.length === 0 ? 'none' : on ? 'ready' : 'quiet');
  const stop = (): void => {
    turn += 1;
    clearTimeout(settling);
    if (playing !== null && deck.state().uri === playing.uri) deck.pause();
    playing = null;
    rest();
  };
  const speak = (from: number): void => {
    const file = files[from];
    if (file === undefined) {
      playing = null;
      rest();
      return;
    }
    const mine = turn;
    void file.then(
      (uri) => {
        if (mine !== turn) return;
        playing = { uri, then: () => speak(from + 1) };
        deck.play(uri);
      },
      () => {
        if (mine === turn) speak(from + 1);
      },
    );
  };
  const hear = (): void => {
    if (playing === null) return;
    const now = deck.state();
    // A voice note, or nothing, took the player.
    if (now.uri !== playing.uri) stop();
    else if (now.ended) playing.then();
    else if (now.playing) put('speaking');
  };
  let unhear: (() => void) | null = null;
  return {
    say(recordings) {
      stop();
      files = recordings.flatMap((recording) => fileOf(recording) ?? []);
      rest();
      if (on) settling = setTimeout(() => speak(0), SETTLE_MS);
    },
    press() {
      const speaking = state === 'speaking';
      on = !speaking;
      stop();
      if (on) speak(0);
    },
    state: () => state,
    subscribe(listener) {
      unhear ??= deck.subscribe(hear);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        unhear?.();
        unhear = null;
      };
    },
  };
}

const SpeakerContext = createContext<LessonSpeaker | null>(null);

/** Round all of Latihan, so a voice turned off stays off from page to page. */
export function LessonSpeakerProvider({
  voice,
  children,
}: {
  /** Absent where the app has no player. */
  readonly voice: LessonVoice | undefined;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const [speaker] = useState(() => (voice === undefined ? null : createLessonSpeaker(voice)));
  return <SpeakerContext.Provider value={speaker}>{children}</SpeakerContext.Provider>;
}

/** Says these lines whenever they change, and falls silent when they go. */
export function useSpoken(lines: readonly LessonLine[]): void {
  const speaker = useContext(SpeakerContext);
  const key = lines.map((line) => recordingOf(line.map((part) => tn(part)).join(' '))).join('/');
  useEffect(() => {
    if (speaker === null || key === '') return undefined;
    speaker.say(key.split('/'));
    return () => speaker.say([]);
  }, [speaker, key]);
}

const silent = (): (() => void) => () => undefined;
const none = (): LessonSpeakerState => 'none';

/** The speaker's button: what it shows, and what a press does. */
export function useSpeakerButton(): {
  readonly state: LessonSpeakerState;
  readonly label: string;
  readonly press: () => void;
} {
  const speaker = useContext(SpeakerContext);
  const state = useSyncExternalStore(speaker?.subscribe ?? silent, speaker?.state ?? none);
  return {
    state,
    label: tn(state === 'speaking' ? 'repair.practice.hush' : 'repair.practice.listen'),
    press: () => speaker?.press(),
  };
}
