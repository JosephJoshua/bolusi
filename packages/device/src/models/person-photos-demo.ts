// Made-up profile photos for the demo and Latihan: a drawn face each, so nobody's is real.
import type { PersonPhotos } from './person-photos.js';

const LOOKS = [
  { wall: '#c9dfe8', skin: '#8a5a3c', hair: '#1d1613', shirt: '#2f6f8f' },
  { wall: '#f0dcc2', skin: '#6f4630', hair: '#120d0b', shirt: '#a4502f' },
  { wall: '#d5e4cf', skin: '#a9714b', hair: '#2a1c15', shirt: '#4a6b3a' },
] as const;

function face(index: number): string {
  const { wall, skin, hair, shirt } = LOOKS[index % LOOKS.length] ?? LOOKS[0];
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><rect width="256" height="256" fill="${wall}"/><ellipse cx="128" cy="262" rx="98" ry="74" fill="${shirt}"/><rect x="106" y="150" width="44" height="52" rx="20" fill="${skin}"/><ellipse cx="128" cy="96" rx="62" ry="60" fill="${hair}"/><ellipse cx="128" cy="116" rx="50" ry="60" fill="${skin}"/><path d="M78 104q50-44 100 0q-6-58-50-58t-50 58z" fill="${hair}"/><circle cx="109" cy="116" r="6" fill="#1b1512"/><circle cx="147" cy="116" r="6" fill="#1b1512"/><path d="M106 146q22 20 44 0" fill="none" stroke="#1b1512" stroke-width="6" stroke-linecap="round"/></svg>`,
  )}`;
}

/** Everyone in `having` has a photo; what the person changes lasts as long as the page. */
export function createDemoPersonPhotos(userId: string, having: readonly string[]): PersonPhotos {
  const uris = new Map(having.map((id, index) => [id, face(index)]));
  const listeners = new Set<() => void>();
  const change = (id: string, uri: string | null): Promise<'done'> => {
    if (uri === null) uris.delete(id);
    else uris.set(id, uri);
    for (const listener of listeners) listener();
    return Promise.resolve('done');
  };
  return {
    photoOf: (id) => uris.get(id) ?? null,
    want: () => undefined,
    has: (id) => uris.has(id),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setOwn: (jpeg) => change(userId, `data:image/jpeg;base64,${jpeg}`),
    remove: (id) => change(id, null),
  };
}
