// The computer's microphone for a question asked out loud in Tanya AI: Opus in WebM at speech
// quality, from the microphone this computer was set to use (`WebcamChoiceProvider`), else the
// first that Windows lists. The stream closes as soon as a recording stops.
import { AI_VOICE_MIME_TYPES, type AiVoiceMimeType } from '@bolusi/schemas';
import { useContext, useMemo } from 'react';

import {
  findMediaInput,
  mediaInputs,
  WebcamChoiceContext,
  type MediaInputChoice,
} from './webcam.js';

/** Speech stays clear at this rate; a minute fits the server's limit. */
const VOICE_BITS_PER_SECOND = 16_000;

export interface WebVoiceRecorder {
  readonly start: () => Promise<'recording' | 'denied' | 'unavailable'>;
  readonly stop: () => Promise<{
    readonly mimeType: AiVoiceMimeType;
    readonly base64: string;
  } | null>;
  readonly cancel: () => void;
  readonly level: () => number;
}

/** The first kind of recording both this browser and the server take. */
function voiceMimeType(): AiVoiceMimeType | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const type of ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    const base = type.split(';')[0] as AiVoiceMimeType;
    if (AI_VOICE_MIME_TYPES.includes(base) && MediaRecorder.isTypeSupported(type)) return base;
  }
  return null;
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function createWebVoiceRecorder(
  microphone: () => MediaInputChoice | null,
): WebVoiceRecorder | undefined {
  const mimeType = voiceMimeType();
  if (mimeType === null || typeof navigator === 'undefined' || !navigator.mediaDevices) {
    return undefined;
  }
  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let chunks: Blob[] = [];
  let context: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let samples = new Uint8Array(0);
  const close = (): void => {
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    void context?.close().catch(() => undefined);
    context = null;
    analyser = null;
  };
  return {
    start: async () => {
      close();
      try {
        const inputs = await mediaInputs('audioinput');
        if (inputs.length === 0) return 'unavailable';
        const found = findMediaInput(inputs, microphone());
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(found?.deviceId ? { deviceId: { exact: found.deviceId } } : {}),
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
      } catch (error) {
        const name = error instanceof DOMException ? error.name : '';
        return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable';
      }
      chunks = [];
      const started = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: VOICE_BITS_PER_SECOND,
      });
      started.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      started.start();
      recorder = started;
      try {
        context = new AudioContext();
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        samples = new Uint8Array(analyser.fftSize);
        context.createMediaStreamSource(stream).connect(analyser);
      } catch {
        analyser = null;
      }
      return 'recording';
    },
    stop: async () => {
      const running = recorder;
      recorder = null;
      if (running === null || running.state === 'inactive') {
        close();
        return null;
      }
      const stopped = new Promise<void>((resolve) => {
        running.onstop = () => resolve();
      });
      running.stop();
      await stopped;
      close();
      const blob = new Blob(chunks, { type: mimeType });
      chunks = [];
      return blob.size === 0 ? null : { mimeType, base64: await toBase64(blob) };
    },
    level: () => {
      if (analyser === null) return 0;
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
      // Speech peaks well under full scale; a normal voice fills most of the bar.
      return Math.min(1, (peak / 128) * 2.5);
    },
    cancel: () => {
      const running = recorder;
      recorder = null;
      chunks = [];
      if (running !== null && running.state !== 'inactive') {
        running.onstop = null;
        running.stop();
      }
      close();
    },
  };
}

/** The recorder for this computer's chosen microphone; undefined where nothing can record. */
export function useWebVoiceRecorder(): WebVoiceRecorder | undefined {
  const { microphone } = useContext(WebcamChoiceContext);
  const deviceId = microphone?.deviceId;
  const label = microphone?.label;
  return useMemo(
    () =>
      createWebVoiceRecorder(() =>
        deviceId === undefined || label === undefined ? null : { deviceId, label },
      ),
    [deviceId, label],
  );
}
