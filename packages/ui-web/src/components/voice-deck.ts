// The window's one player for voice notes: a single <audio> that swaps its file, so two notes
// never talk over each other. A file arrives as a `data:` uri; it is played from a `blob:` url,
// which the page's media policy allows, made once per file and released when another takes its place.

export interface DomVoiceDeckState {
  readonly uri: string | null;
  readonly playing: boolean;
  readonly progress: number;
  readonly ended: boolean;
}

/** How a file is played: `from` is 0 to 1; `lengthMs` stands in where the file tells no length. */
export interface DomVoicePlay {
  readonly rate?: number;
  readonly from?: number | undefined;
  readonly lengthMs?: number | undefined;
}

export interface DomVoiceDeck {
  play(uri: string, how?: DomVoicePlay): void;
  pause(): void;
  /** Stops, and lets go of the file. */
  release(): void;
  state(): DomVoiceDeckState;
  subscribe(listener: () => void): () => void;
}

function playable(uri: string): string {
  if (!uri.startsWith('data:')) return uri;
  const comma = uri.indexOf(',');
  const mime = uri.slice(5, comma).split(';')[0] ?? '';
  const binary = atob(uri.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

export function createDomVoiceDeck(): DomVoiceDeck {
  let audio: HTMLAudioElement | null = null;
  let url: string | null = null;
  let lengthMs = 0;
  let state: DomVoiceDeckState = { uri: null, playing: false, progress: 0, ended: false };
  const listeners = new Set<() => void>();
  const put = (next: DomVoiceDeckState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  // A recorded WebM reports no length until it has played through once.
  const lengthOf = (deck: HTMLAudioElement): number =>
    Number.isFinite(deck.duration) && deck.duration > 0 ? deck.duration : lengthMs / 1000;
  const read = (): void => {
    if (audio === null) return;
    const { currentTime, paused, ended } = audio;
    const duration = lengthOf(audio);
    put({
      uri: state.uri,
      playing: !paused && !ended,
      progress: ended || duration <= 0 ? 0 : Math.min(1, currentTime / duration),
      ended,
    });
  };
  const ready = (): HTMLAudioElement => {
    if (audio !== null) return audio;
    const made = new Audio();
    for (const event of ['play', 'pause', 'ended', 'timeupdate', 'error'] as const) {
      made.addEventListener(event, read);
    }
    audio = made;
    return made;
  };
  const drop = (): void => {
    if (url?.startsWith('blob:') === true) URL.revokeObjectURL(url);
    url = null;
  };
  return {
    play(uri, how) {
      const deck = ready();
      const from = how?.from;
      lengthMs = how?.lengthMs ?? 0;
      if (state.uri !== uri) {
        drop();
        url = playable(uri);
        deck.src = url;
        put({ uri, playing: false, progress: from ?? 0, ended: false });
      } else if (deck.ended) {
        deck.currentTime = 0;
      }
      // A new file starts at the ordinary speed again, so both are set.
      deck.defaultPlaybackRate = how?.rate ?? 1;
      deck.playbackRate = how?.rate ?? 1;
      if (from !== undefined) {
        const go = (): void => {
          deck.currentTime = from * lengthOf(deck);
        };
        if (deck.readyState > 0) go();
        else deck.addEventListener('loadedmetadata', go, { once: true });
      }
      void deck.play().catch(read);
    },
    release() {
      if (audio === null) return;
      audio.pause();
      drop();
      audio.removeAttribute('src');
      audio.load();
      put({ uri: null, playing: false, progress: 0, ended: false });
    },
    pause() {
      audio?.pause();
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
