// The `expo-audio` recorder behind a question asked out loud in Tanya AI. The one file that imports
// `expo-audio`; like `native-video.tsx` it keeps the native module out of everything testable.
//
// Speech only: mono AAC in MP4 at 16 kHz and 16 kbit/s, so a minute is some 120 KB, under the
// server's limit. The file is read once, sent, and deleted; nothing is kept on the phone.
import type { VoiceDeck, VoiceDeckState, VoiceRecorder } from '@bolusi/modules/screen-kit';
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  createAudioPlayer,
  useAudioRecorder,
  type AudioPlayer,
  type RecordingOptions,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { useMemo } from 'react';

const OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 16_000,
  isMeteringEnabled: true,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.MEDIUM,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: { mimeType: 'audio/webm', bitsPerSecond: 16_000 },
};

/** Metering is in decibels; a quiet room is near -60, a voice near the phone near -10. */
const QUIET_DB = -60;

function removeFile(uri: string | null): void {
  if (uri === null) return;
  try {
    new File(uri).delete();
  } catch {
    // Already gone; the system clears its cache too.
  }
}

export function useNativeVoiceRecorder(): VoiceRecorder | undefined {
  const recorder = useAudioRecorder(OPTIONS);
  return useMemo((): VoiceRecorder => {
    const release = (): void => {
      void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    };
    return {
      start: async () => {
        try {
          const permission = await requestRecordingPermissionsAsync();
          if (!permission.granted) return 'denied';
          await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
          await recorder.prepareToRecordAsync();
          recorder.record();
          return 'recording';
        } catch {
          release();
          return 'unavailable';
        }
      },
      stop: async () => {
        if (!recorder.isRecording) return null;
        await recorder.stop();
        release();
        const uri = recorder.uri;
        if (uri === null) return null;
        try {
          return { mimeType: 'audio/mp4', base64: await new File(uri).base64() };
        } finally {
          removeFile(uri);
        }
      },
      cancel: () => {
        if (!recorder.isRecording) return;
        void recorder
          .stop()
          .then(() => removeFile(recorder.uri))
          .catch(() => undefined)
          .finally(release);
      },
      level: () => {
        if (!recorder.isRecording) return 0;
        const db = recorder.getStatus().metering;
        return db === undefined ? 0 : Math.min(1, Math.max(0, (db - QUIET_DB) / -QUIET_DB));
      },
    };
  }, [recorder]);
}

/**
 * The phone's one player for voice notes (the staff chat), made at the first note played. Its file
 * is a decrypted copy in the cache; the player only reads it.
 */
export function createNativeVoiceDeck(): VoiceDeck {
  let player: AudioPlayer | null = null;
  let state: VoiceDeckState = { uri: null, playing: false, progress: 0, ended: false };
  const listeners = new Set<() => void>();
  const put = (next: VoiceDeckState): void => {
    if (
      next.uri === state.uri &&
      next.playing === state.playing &&
      next.progress === state.progress &&
      next.ended === state.ended
    ) {
      return;
    }
    state = next;
    for (const listener of listeners) listener();
  };
  const ready = (): AudioPlayer => {
    if (player !== null) return player;
    const made = createAudioPlayer(null, { updateInterval: 100 });
    made.addListener('playbackStatusUpdate', (status) => {
      const ended = status.didJustFinish;
      put({
        uri: state.uri,
        playing: status.playing && !ended,
        progress:
          ended || status.duration <= 0 ? 0 : Math.min(1, status.currentTime / status.duration),
        ended,
      });
    });
    player = made;
    return made;
  };
  return {
    play(uri) {
      const deck = ready();
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
        () => undefined,
      );
      if (state.uri !== uri) {
        deck.replace(uri);
        put({ uri, playing: false, progress: 0, ended: false });
      } else if (deck.duration > 0 && deck.currentTime >= deck.duration) {
        void deck.seekTo(0);
      }
      deck.play();
    },
    pause() {
      player?.pause();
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
