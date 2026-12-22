// The window's one player for voice notes: a single <audio> that swaps its file, so two notes
// never talk over each other. A file arrives as a `data:` uri; it is played from a `blob:` url,
// which the page's media policy allows, made once per file and released when another takes its place.

export interface DomVoiceDeckState {
  readonly uri: string | null;
  readonly playing: boolean;
  readonly progress: number;
  readonly ended: boolean;
}

export interface DomVoiceDeck {
  play(uri: string): void;
  pause(): void;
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
  let state: DomVoiceDeckState = { uri: null, playing: false, progress: 0, ended: false };
  const listeners = new Set<() => void>();
  const put = (next: DomVoiceDeckState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const read = (): void => {
    if (audio === null) return;
    const { duration, currentTime, paused, ended } = audio;
    put({
      uri: state.uri,
      playing: !paused && !ended,
      // A recorded WebM reports no length until it has played through once.
      progress:
        ended || !Number.isFinite(duration) || duration <= 0
          ? 0
          : Math.min(1, currentTime / duration),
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
  return {
    play(uri) {
      const deck = ready();
      if (state.uri !== uri) {
        if (url?.startsWith('blob:') === true) URL.revokeObjectURL(url);
        url = playable(uri);
        deck.src = url;
        put({ uri, playing: false, progress: 0, ended: false });
      } else if (deck.ended) {
        deck.currentTime = 0;
      }
      void deck.play().catch(read);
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
