// The window's sound: its one player for voice notes, and the microphone it falls silent for.
import { hushable, type VoiceRecorder } from '@bolusi/modules/screen-kit';
import { createDomVoiceDeck, useWebVoiceRecorder } from '@bolusi/ui-web';
import { useMemo } from 'react';

/** The window's one player for voice notes. */
export const WINDOW_VOICE_DECK = hushable(createDomVoiceDeck());

/** The recorder for this computer's microphone; undefined where nothing can record. */
export function useWindowVoiceRecorder(): VoiceRecorder | undefined {
  const recorder = useWebVoiceRecorder();
  return useMemo(
    () => (recorder === undefined ? undefined : WINDOW_VOICE_DECK.quietFor(recorder)),
    [recorder],
  );
}
