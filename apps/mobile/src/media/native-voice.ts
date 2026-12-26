// The `expo-audio` recorder behind a question asked out loud in Tanya AI. The one file that imports
// `expo-audio`; like `native-video.tsx` it keeps the native module out of everything testable.
//
// Speech only: mono AAC in MP4 at 16 kHz and 16 kbit/s, so a minute is some 120 KB, under the
// server's limit. The file is read once, sent, and deleted; nothing is kept on the phone.
import type {
  VoiceDeck,
  VoiceDeckState,
  VoicePlay,
  VoiceRecorder,
} from '@bolusi/modules/screen-kit';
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
import { File, Paths } from 'expo-file-system';
import { useMemo } from 'react';
import { Platform } from 'react-native';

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

/** One that lay there when the app was closed is nobody's any more: gone as the app starts. */
export function clearHeldVoice(): void {
  removeFile(heldFile().uri);
}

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
    // Between `start` and `stop` or `cancel`, also while a phone call has it paused.
    let open = false;
    let recorded = 0;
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
          recorded = 0;
          open = true;
          return 'recording';
        } catch {
          release();
          return 'unavailable';
        }
      },
      stop: async () => {
        if (!open) return null;
        open = false;
        try {
          await recorder.stop();
        } finally {
          release();
        }
        const uri = recorder.uri;
        if (uri === null) return null;
        try {
          return { mimeType: 'audio/mp4', base64: await new File(uri).base64() };
        } finally {
          removeFile(uri);
        }
      },
      cancel: () => {
        if (!open) return;
        open = false;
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
      recordedMs: () => {
        // On an iPhone a call can stop the sound without `expo-audio` hearing of it, and its own
        // count then goes on; the system's stands still, or falls to nothing once stopped.
        const now =
          Platform.OS === 'ios' ? recorder.currentTime * 1000 : recorder.getStatus().durationMillis;
        recorded = Math.max(recorded, now);
        return recorded;
      },
    };
  }, [recorder]);
}

/** Where a recording heard before it is sent lies while the player holds it. */
const heldFile = (): File => new File(Paths.cache, 'voice-held.m4a');

/** A recording given as its bytes is written to a file, the only thing the phone's player takes. */
function playable(uri: string): string {
  if (!uri.startsWith('data:')) return uri;
  const file = heldFile();
  file.write(uri.slice(uri.indexOf(',') + 1), { encoding: 'base64' });
  return file.uri;
}

/** The phone's sound on the speaker, or at the ear; iOS has an earpiece only while it may record. */
function soundAt(ear: boolean): Promise<void> {
  return setAudioModeAsync({
    allowsRecording: ear,
    playsInSilentMode: true,
    shouldRouteThroughEarpiece: ear,
  }).catch(() => undefined);
}

/**
 * The phone's one player for voice notes (the staff chat), made at the first note played. Its file
 * is a decrypted copy in the cache; the player only reads it.
 */
export function createNativeVoiceDeck(): VoiceDeck {
  let player: AudioPlayer | null = null;
  let state: VoiceDeckState = { uri: null, playing: false, progress: 0, ended: false };
  let how: VoicePlay = {};
  // The place to start a file that is still loading from.
  let from: number | null = null;
  // The phone is in its calling mode: put back as soon as the note stops.
  let atEar = false;
  // Bumped by whatever stops a note, so one waiting for the ear does not start after it.
  let turn = 0;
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
  const leaveEar = (): void => {
    if (!atEar) return;
    atEar = false;
    void soundAt(false);
  };
  const lengthOf = (seconds: number): number =>
    seconds > 0 ? seconds : (how.lengthMs ?? 0) / 1000;
  const seek = (deck: AudioPlayer, to: number, seconds: number): void => {
    void deck.seekTo(to * lengthOf(seconds)).catch(() => undefined);
  };
  const ready = (): AudioPlayer => {
    if (player !== null) return player;
    const made = createAudioPlayer(null, { updateInterval: 100 });
    made.addListener('playbackStatusUpdate', (status) => {
      if (from !== null && status.isLoaded) {
        seek(made, from, status.duration);
        from = null;
        return;
      }
      const ended = status.didJustFinish;
      const length = lengthOf(status.duration);
      if (ended) leaveEar();
      put({
        uri: state.uri,
        playing: status.playing && !ended,
        progress: from ?? (ended || length <= 0 ? 0 : Math.min(1, status.currentTime / length)),
        ended,
      });
    });
    player = made;
    return made;
  };
  const stop = (): void => {
    turn += 1;
    player?.pause();
    leaveEar();
  };
  const dropHeld = (): void => {
    if (state.uri?.startsWith('data:') === true) removeFile(heldFile().uri);
  };
  return {
    play(uri, asked = {}) {
      const deck = ready();
      how = asked;
      turn += 1;
      const mine = turn;
      if (state.uri !== uri) {
        dropHeld();
        from = how.from ?? null;
        deck.replace(playable(uri));
        put({ uri, playing: false, progress: how.from ?? 0, ended: false });
      } else if (how.from !== undefined) {
        if (deck.isLoaded) seek(deck, how.from, deck.duration);
        else from = how.from;
      } else if (deck.duration > 0 && deck.currentTime >= deck.duration) {
        void deck.seekTo(0);
      }
      const start = (): void => {
        if (turn !== mine) return;
        deck.play();
        deck.setPlaybackRate(how.rate ?? 1, 'high');
      };
      const ear = how.ear === true;
      const moved = soundAt(ear);
      // The switch between ear and speaker comes first, or the first words come out of the other.
      if (ear !== atEar) void moved.then(start);
      else start();
      atEar = ear;
    },
    pause: stop,
    release() {
      stop();
      dropHeld();
      from = null;
      player?.replace(null);
      put({ uri: null, playing: false, progress: 0, ended: false });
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
