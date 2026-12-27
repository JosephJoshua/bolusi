// A question asked out loud in Tanya AI (docs/ai.md, "Questions by voice"): the screen records at
// most a minute, the server writes it down, and the words land in the question being typed for the
// person to check before asking. Nothing is asked by voice alone. Phone and PC draw this state and
// bring their own recorder; the rules live here once.
import { AI_VOICE_MAX_BYTES, AI_VOICE_MAX_SECONDS, type AiVoiceMimeType } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useLive } from './charts.js';

/** A finished recording, as the server takes it. */
export interface VoiceClip {
  readonly mimeType: AiVoiceMimeType;
  readonly base64: string;
}

/** The device's microphone: one recording at a time. */
export interface VoiceRecorder {
  /** Asks for the microphone and starts recording. */
  readonly start: () => Promise<'recording' | 'denied' | 'unavailable'>;
  /** Stops and hands back what was recorded; null when nothing was. */
  readonly stop: () => Promise<VoiceClip | null>;
  /** Stops and throws the recording away; does nothing when not recording. */
  readonly cancel: () => void;
  /** How loud the microphone hears the room now, 0 to 1; 0 when not recording. */
  readonly level: () => number;
  /**
   * How long has been recorded: a phone call pauses it, while the clock goes on. Without it the time
   * since the start counts.
   */
  readonly recordedMs?: (() => number) | undefined;
}

/** Why a recording came to nothing before the server heard it. */
export type VoiceProblem = 'micDenied' | 'noMic' | 'tooShort' | 'tooLong';

export type VoiceState<O> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'recording'; readonly seconds: number }
  | { readonly kind: 'writing' }
  | { readonly kind: 'problem'; readonly problem: VoiceProblem }
  | { readonly kind: 'failed'; readonly outcome: O };

export interface Voice<O> {
  readonly state: VoiceState<O>;
  /** The microphone is open or its words are being written down: nothing else is asked. */
  readonly busy: boolean;
  readonly start: () => void;
  /** Stops recording and writes down what was said. */
  readonly finish: () => void;
  /** Stops and keeps nothing. */
  readonly cancel: () => void;
  /** Puts away a failure the screen has shown. */
  readonly dismiss: () => void;
  /** How loud the microphone hears the room now, 0 to 1, for a level the screen draws. */
  readonly level: () => number;
  /** This device can record; without it the screen shows no microphone. */
  readonly available: boolean;
}

/** Shorter than this is a tap, not a question. */
const MIN_RECORDING_MS = 700;

/** A base64 string's length in bytes. */
function base64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

export function useVoice<O>({
  recorder,
  transcribe,
  textOf,
  onText,
  limits,
  onLongest,
}: {
  /** Absent where this device cannot record, and while the screen is out of sight: one under way is
   * thrown away. The screen then shows no microphone. */
  readonly recorder: VoiceRecorder | undefined;
  /** What is done with a finished recording; `heldMs` is how long the microphone was open. */
  readonly transcribe: (clip: VoiceClip, heldMs: number) => Promise<O>;
  /** The longest recording and the biggest file; a question's limits when left out. */
  readonly limits?: { readonly seconds: number; readonly bytes: number } | undefined;
  /** Told just before a recording is stopped for being the longest, which nobody pressed for. */
  readonly onLongest?: (() => void) | undefined;
  /** The words written down, or null when the outcome is a failure the screen explains. */
  readonly textOf: (outcome: O) => string | null;
  /** Lands the words in the question being typed. */
  readonly onText: (text: string) => void;
}): Voice<O> {
  const maxSeconds = limits?.seconds ?? AI_VOICE_MAX_SECONDS;
  const maxBytes = limits?.bytes ?? AI_VOICE_MAX_BYTES;
  const [state, setState] = useState<VoiceState<O>>({ kind: 'idle' });
  const live = useLive();
  const startedAt = useRef(0);
  // Bumped by cancel and by a new start: an older recording's words never land.
  const generation = useRef(0);
  const finishing = useRef(false);

  const recorded = useCallback(
    () => recorder?.recordedMs?.() ?? Date.now() - startedAt.current,
    [recorder],
  );

  const finish = useCallback(() => {
    if (recorder === undefined || finishing.current) return;
    finishing.current = true;
    const mine = generation.current;
    const heldMs = recorded();
    setState({ kind: 'writing' });
    void recorder
      .stop()
      .catch(() => null)
      .then(async (clip) => {
        if (!live.current || generation.current !== mine) return;
        if (clip === null || heldMs < MIN_RECORDING_MS) {
          setState({ kind: 'problem', problem: 'tooShort' });
          return;
        }
        if (base64Bytes(clip.base64) > maxBytes) {
          setState({ kind: 'problem', problem: 'tooLong' });
          return;
        }
        const outcome = await transcribe(clip, heldMs);
        if (!live.current || generation.current !== mine) return;
        const text = textOf(outcome);
        if (text === null) {
          setState({ kind: 'failed', outcome });
          return;
        }
        onText(text);
        setState({ kind: 'idle' });
      })
      .finally(() => {
        if (generation.current === mine) finishing.current = false;
      });
  }, [live, maxBytes, onText, recorded, recorder, textOf, transcribe]);

  const start = useCallback(() => {
    if (recorder === undefined) return;
    generation.current += 1;
    finishing.current = false;
    const mine = generation.current;
    setState({ kind: 'starting' });
    void recorder
      .start()
      .catch(() => 'unavailable' as const)
      .then((started) => {
        if (!live.current || generation.current !== mine) {
          if (started === 'recording') recorder.cancel();
          return;
        }
        if (started !== 'recording') {
          setState({ kind: 'problem', problem: started === 'denied' ? 'micDenied' : 'noMic' });
          return;
        }
        startedAt.current = Date.now();
        setState({ kind: 'recording', seconds: 0 });
      });
  }, [live, recorder]);

  const cancel = useCallback(() => {
    generation.current += 1;
    finishing.current = false;
    recorder?.cancel();
    setState({ kind: 'idle' });
  }, [recorder]);

  const dismiss = useCallback(() => {
    setState((now) => (now.kind === 'problem' || now.kind === 'failed' ? { kind: 'idle' } : now));
  }, []);

  // The clock while recording, and the stop at the longest a question may be.
  const recording = state.kind === 'recording';
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const seconds = Math.floor(recorded() / 1000);
      if (seconds >= maxSeconds) {
        onLongest?.();
        finish();
        return;
      }
      setState((now) =>
        now.kind === 'recording' && now.seconds !== seconds ? { kind: 'recording', seconds } : now,
      );
    }, 250);
    return () => clearInterval(timer);
  }, [finish, maxSeconds, onLongest, recorded, recording]);

  // The microphone closes, and nothing said is kept, as the person leaves the screen, the idle lock
  // hides it, or it is given no recorder any more.
  useEffect(
    () => () => {
      generation.current += 1;
      finishing.current = false;
      recorder?.cancel();
      setState({ kind: 'idle' });
    },
    [recorder],
  );

  return {
    state,
    busy: state.kind === 'starting' || state.kind === 'recording' || state.kind === 'writing',
    start,
    finish,
    cancel,
    dismiss,
    level: recorder?.level ?? (() => 0),
    available: recorder !== undefined,
  };
}

/** The microphone's level while recording, read a dozen times a second for the screen to draw. */
export function useVoiceLevel(voice: Pick<Voice<unknown>, 'state' | 'level'>): number {
  const [level, setLevel] = useState(0);
  const recording = voice.state.kind === 'recording';
  const read = voice.level;
  useEffect(() => {
    if (!recording) {
      setLevel(0);
      return;
    }
    // In tenths, so a slow device re-renders only when the level visibly moves.
    const timer = setInterval(() => setLevel(Math.round(read() * 10) / 10), 80);
    return () => clearInterval(timer);
  }, [read, recording]);
  return level;
}
