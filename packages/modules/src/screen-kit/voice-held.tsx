// A recording heard before it is sent: finished without going out, it waits in place of the message
// field to be played, sent or thrown away. Nothing of it is kept on the device until it is sent, and
// it is gone once the chat is left or the screen locks, as a recording under way is.
import type { ChatVoice } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { UseVoicePlayback } from './staff-chat.js';
import type { ThumbnailLoader } from './thumbnail.js';
import type { VoiceClip, VoiceRecorder } from './voice.js';

export type VoiceOutcome = 'sent' | 'notKept' | 'held';

export interface HeldVoice {
  /** The recording as a voice note's row draws it. */
  readonly voice: ChatVoice;
  readonly load: ThumbnailLoader;
  readonly sending: boolean;
  /** It could not be kept to be sent; it is still here to try again. */
  readonly notKept: boolean;
  readonly send: () => void;
  readonly discard: () => void;
}

interface Held {
  readonly clip: VoiceClip;
  readonly heldMs: number;
  readonly state: 'ready' | 'sending' | 'notKept';
}

export function useHeldVoice({
  recorder,
  send,
  onSent,
}: {
  /** Its going away (left, locked) lets go of the recording. */
  readonly recorder: VoiceRecorder | undefined;
  readonly send: (clip: VoiceClip, heldMs: number) => Promise<'sent' | 'notKept'>;
  readonly onSent: () => void;
}): {
  readonly held: HeldVoice | null;
  /** Whether the recording under way waits here once finished, instead of going out. */
  readonly hold: (on: boolean) => void;
  /** What a finished recording comes to: held, or sent at once. */
  readonly take: (clip: VoiceClip, heldMs: number) => Promise<VoiceOutcome>;
} {
  const [held, setHeld] = useState<Held | null>(null);
  const holding = useRef(false);
  // Bumped as a recording is let go of: a send that ends later changes nothing on the screen.
  const turn = useRef(0);
  const sending = useRef(false);
  const drop = useCallback(() => {
    turn.current += 1;
    sending.current = false;
    holding.current = false;
    setHeld(null);
  }, []);
  useEffect(() => drop, [drop, recorder]);

  const take = useCallback(
    (clip: VoiceClip, heldMs: number): Promise<VoiceOutcome> => {
      if (!holding.current) return send(clip, heldMs);
      holding.current = false;
      setHeld({ clip, heldMs, state: 'ready' });
      return Promise.resolve('held');
    },
    [send],
  );
  const sendHeld = useCallback(() => {
    if (held === null || sending.current) return;
    sending.current = true;
    const mine = turn.current;
    setHeld({ ...held, state: 'sending' });
    void send(held.clip, held.heldMs).then((outcome) => {
      if (turn.current !== mine) return;
      if (outcome === 'notKept') {
        sending.current = false;
        setHeld({ ...held, state: 'notKept' });
      } else {
        drop();
        onSent();
      }
    });
  }, [drop, held, onSent, send]);

  const clip = held?.clip;
  const load = useMemo<ThumbnailLoader>(() => {
    const uri = clip === undefined ? '' : `data:${clip.mimeType};base64,${clip.base64}`;
    return () => Promise.resolve({ kind: 'ready', uri });
  }, [clip]);
  return {
    held:
      held === null
        ? null
        : {
            voice: {
              kind: 'audio',
              mediaId: 'held',
              sha256: '',
              mime: held.clip.mimeType === 'audio/webm' ? 'audio/webm' : 'audio/mp4',
              sizeBytes: 0,
              durationMs: held.heldMs,
            },
            load,
            sending: held.state === 'sending',
            notKept: held.state === 'notKept',
            send: sendHeld,
            discard: drop,
          },
    hold: useCallback((on: boolean) => {
      holding.current = on;
    }, []),
    take,
  };
}

/** The player for a held recording, which falls silent and lets its sound go with the recording. */
export function useHeldPlayback(usePlayback: UseVoicePlayback): UseVoicePlayback {
  return useMemo(
    () =>
      function useReleasingPlayback(uri, lengthMs) {
        const playback = usePlayback(uri, lengthMs);
        const release = playback.release;
        useEffect(() => () => release?.(), [release]);
        return playback;
      },
    [usePlayback],
  );
}
