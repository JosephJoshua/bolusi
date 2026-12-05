// The `expo-audio` recorder behind a question asked out loud in Tanya AI. The one file that imports
// `expo-audio`; like `native-video.tsx` it keeps the native module out of everything testable.
//
// Speech only: mono AAC in MP4 at 16 kHz and 16 kbit/s, so a minute is some 120 KB, under the
// server's limit. The file is read once, sent, and deleted; nothing is kept on the phone.
import type { VoiceRecorder } from '@bolusi/modules/screen-kit';
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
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
