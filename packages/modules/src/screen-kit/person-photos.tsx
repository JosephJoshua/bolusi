// Profile photos in the signed-in shell: every avatar under the provider shows its person's photo,
// and the one hook that sets or takes one away, on the phone and the PC.
import { t } from '@bolusi/i18n';
import { PersonPhotoProvider, type PersonPhotoSource } from '@bolusi/ui/person-photo';
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

export type PersonPhotoFailure = 'offline' | 'refused' | 'gone' | 'failed';

export interface PersonPhotoControls extends PersonPhotoSource {
  /** Whether the person has a photo, though it may not be here yet. */
  has(userId: string): boolean;
  /** The signed-in person's own new photo: a small square JPEG in base64. */
  setOwn(jpeg: string): Promise<'done' | PersonPhotoFailure>;
  remove(userId: string): Promise<'done' | PersonPhotoFailure>;
}

/** Where a photo comes from: base64 of a small square JPEG, or why there is none. */
export type PersonPhotoTaking = () => Promise<
  { readonly jpeg: string } | 'closed' | 'noCamera' | 'unreadable'
>;

interface Shared {
  readonly photos: PersonPhotoControls;
  /** Whether the signed-in person may take a colleague's photo away: an owner. */
  readonly mayRemove: boolean;
}
const Controls = createContext<Shared | null>(null);

export function PersonPhotos({
  photos,
  mayRemove,
  children,
}: {
  readonly photos: PersonPhotoControls | undefined;
  readonly mayRemove: boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  const shared = useMemo(
    () => (photos === undefined ? null : { photos, mayRemove }),
    [photos, mayRemove],
  );
  return (
    <PersonPhotoProvider photos={photos ?? null}>
      <Controls.Provider value={shared}>{children}</Controls.Provider>
    </PersonPhotoProvider>
  );
}

export interface PersonPhotoEdit {
  readonly has: boolean;
  /** An owner may take this person's photo away. */
  readonly mayRemove: boolean;
  readonly busy: boolean;
  /** Why the last try changed nothing, in words. */
  readonly problem: string | null;
  /** Resolves true once the photo is the person's. */
  readonly set: (take: PersonPhotoTaking) => Promise<boolean>;
  readonly remove: () => Promise<boolean>;
}

const PROBLEM = {
  offline: 'auth.profilePhoto.problem.offline',
  refused: 'auth.profilePhoto.problem.refused',
  gone: 'auth.profilePhoto.problem.failed',
  failed: 'auth.profilePhoto.problem.failed',
  noCamera: 'auth.profilePhoto.problem.camera',
  unreadable: 'auth.profilePhoto.problem.unreadable',
} as const;

const NEVER = (): (() => void) => () => undefined;

/** Changing one person's photo; null where there are no photos (Latihan, a device with no server). */
export function usePersonPhotoEdit(userId: string): PersonPhotoEdit | null {
  const shared = useContext(Controls);
  const photos = shared?.photos;
  const has = useSyncExternalStore(photos?.subscribe ?? NEVER, () => photos?.has(userId) ?? false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<keyof typeof PROBLEM | null>(null);
  const running = useRef(false);
  if (shared === null || photos === undefined) return null;

  const run = async (
    work: () => Promise<'done' | 'closed' | keyof typeof PROBLEM>,
  ): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setProblem(null);
    const end = await work().catch(() => 'failed' as const);
    running.current = false;
    setBusy(false);
    if (end !== 'done' && end !== 'closed') setProblem(end);
    return end === 'done';
  };
  return {
    has,
    mayRemove: shared.mayRemove && has,
    busy,
    problem: problem === null ? null : t(PROBLEM[problem]),
    set: (take) =>
      run(async () => {
        const taken = await take();
        return typeof taken === 'string' ? taken : photos.setOwn(taken.jpeg);
      }),
    remove: () => run(() => photos.remove(userId)),
  };
}
