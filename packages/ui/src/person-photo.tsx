/**
 * The faces behind the avatars. The signed-in shell provides where photos come from; an avatar asks
 * for its person's and shows initials while there is none, or outside a signed-in screen. No React
 * Native here: the PC's avatar reads the same source.
 */
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';

export interface PersonPhotoSource {
  /** The person's photo as a data uri, null while there is none here. */
  photoOf(userId: string): string | null;
  /** Someone's avatar is on screen: their photo is fetched if it is not here. */
  want(userId: string): void;
  subscribe(listener: () => void): () => void;
}

const Source = createContext<PersonPhotoSource | null>(null);

export function PersonPhotoProvider({
  photos,
  children,
}: {
  readonly photos: PersonPhotoSource | null;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <Source.Provider value={photos}>{children}</Source.Provider>;
}

const NEVER = (): (() => void) => () => undefined;

export function usePersonPhoto(userId: string): string | null {
  const source = useContext(Source);
  const uri = useSyncExternalStore(
    source?.subscribe ?? NEVER,
    () => source?.photoOf(userId) ?? null,
  );
  useEffect(() => source?.want(userId), [source, userId]);
  return uri;
}
