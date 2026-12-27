// How this device plays voice notes: the speed, which it remembers, and the listening ear, which it
// forgets, so the next person's note starts on the speaker. One for the whole app, as the player is;
// what else the player says (the lessons read aloud) takes nothing from here.
export const VOICE_RATES = [1, 1.5, 2] as const;
export type VoiceRate = (typeof VOICE_RATES)[number];

export interface VoiceTuningState {
  readonly rate: VoiceRate;
  /** Played at the listening ear; null where the device has no earpiece to play it at. */
  readonly ear: boolean | null;
}

export interface VoiceTuning {
  state(): VoiceTuningState;
  subscribe(listener: () => void): () => void;
  setRate(rate: VoiceRate): void;
  setEar(on: boolean): void;
}

/** Where the speed is kept between two starts of the app. */
export interface VoiceRateStore {
  read(): Promise<string | null> | string | null;
  write(value: string): unknown;
}

const rateOf = (value: string | null): VoiceRate | null =>
  VOICE_RATES.find((rate) => String(rate) === value) ?? null;

export function createVoiceTuning({
  store,
  ear,
}: {
  readonly store?: VoiceRateStore | undefined;
  /** This device can play at the ear. */
  readonly ear: boolean;
}): VoiceTuning {
  let state: VoiceTuningState = { rate: 1, ear: ear ? false : null };
  let chosen = false;
  const listeners = new Set<() => void>();
  const put = (next: VoiceTuningState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  void Promise.resolve(store?.read() ?? null).then(
    (value) => {
      const rate = rateOf(value);
      if (rate !== null && !chosen) put({ ...state, rate });
    },
    // Nothing remembered: the ordinary speed.
    () => undefined,
  );
  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setRate(rate) {
      chosen = true;
      put({ ...state, rate });
      void Promise.resolve(store?.write(String(rate))).catch(() => undefined);
    },
    setEar(on) {
      if (state.ear !== null) put({ ...state, ear: on });
    },
  };
}

/** The speed after this one, back to the first past the last. */
export function nextVoiceRate(rate: VoiceRate): VoiceRate {
  return VOICE_RATES[(VOICE_RATES.indexOf(rate) + 1) % VOICE_RATES.length] ?? 1;
}
