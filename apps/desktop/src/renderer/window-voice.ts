// The window's sound: its one player for voice notes, and the microphone it falls silent for.
import {
  createVoiceTuning,
  hushable,
  voicePlaybackOf,
  type VoiceRecorder,
} from '@bolusi/modules/screen-kit';
import { createDomVoiceDeck, useWebVoiceRecorder } from '@bolusi/ui-web';
import { useMemo } from 'react';

/** The window's one player for voice notes. */
export const WINDOW_VOICE_DECK = hushable(createDomVoiceDeck());

/** How fast voice notes play on this PC or in this browser. */
const VOICE_RATE_KEY = 'bolusi.chat.voiceRate';
export const WINDOW_VOICE_TUNING = createVoiceTuning({
  store: {
    read: () => window.localStorage.getItem(VOICE_RATE_KEY),
    write: (value) => window.localStorage.setItem(VOICE_RATE_KEY, value),
  },
  ear: false,
});
export const WINDOW_VOICE_PLAYBACK = voicePlaybackOf(WINDOW_VOICE_DECK, WINDOW_VOICE_TUNING);

/** The recorder for this computer's microphone; undefined where nothing can record. */
export function useWindowVoiceRecorder(): VoiceRecorder | undefined {
  const recorder = useWebVoiceRecorder();
  return useMemo(
    () => (recorder === undefined ? undefined : WINDOW_VOICE_DECK.quietFor(recorder)),
    [recorder],
  );
}
