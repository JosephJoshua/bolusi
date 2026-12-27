// Toasts: the one way both apps say a step is done. A short note at the bottom of the window that
// goes by itself, with Batalkan when the step can be taken back. Errors and refusals stay inline
// beside what they are about, a dialog comes only before a destructive or money-heavy step, and a
// banner is kept for a lasting state (docs/design-guide.md, "Feedback").
//
// Batalkan takes back a small slip (a wrong status, the wrong technician) by recording the change
// that reverses it. Nothing is held back or deleted: the slip and its reverse are both ordinary,
// server-checked changes. Money, stock leaving and what the customer sees keep their confirms and
// formal reversals instead (flow-navigation.md).
//
// A toast belongs to the screen its step lands on (the PC passes the page and the open servisan,
// the phone its tab) and to the record that screen shows (`useToastScope`: the person open in Gaji,
// the part open in Barang): it survives the step closing behind it, and goes as soon as the person
// moves to another screen or another record (a step or a task dialog opening counts: `FlowScreen`
// and `TaskDialog` name themselves), so a note never follows them about. A new note replaces earlier plain ones; toasts still offering
// Batalkan stack under it (newest nearest the bottom, at most `TOAST_STACK`), each going after its
// own window. News (an answer to a request the person made) is about no screen: it stays longer,
// wherever they go, with "Lihat" when it has a record to open. Each app draws them (`ToastHost` on the phone
// and on the PC) from `useShownToasts`.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';

/** How long a done note stays. */
export const TOAST_MS = 5_000;
/** How long Batalkan stays offered, and a note to act on: a little longer, so it can be reached. */
export const UNDO_WINDOW_MS = 8_000;
/** How long news stays: it comes unasked, so there is time to look up and read it. */
export const NEWS_MS = 20_000;
/** At most this many show at once; a newer one pushes the oldest out. */
export const TOAST_STACK = 2;

export interface ToastOffer {
  /** What was just done, already localized ("Ditandai tunggu sparepart."). */
  readonly message: string;
  /** Records the reverse change. A refusal comes back as the error it throws. */
  readonly undo?: (() => Promise<void>) | undefined;
  /**
   * The records the step changed (a servisan's id). A later toast about any of them takes Batalkan
   * off this one: once something newer happened to the record, this step is no longer the last.
   */
  readonly subjects?: readonly string[] | undefined;
  /**
   * The record whose own page the step opens, when that page is in another place: the toast waits
   * for it (at most its own window) instead of going with the place it was raised in.
   */
  readonly lands?: string | undefined;
  /** `neutral` for a step that is no good news (a payment flagged missing): no success tick. */
  readonly tone?: ToastNoteTone | undefined;
  /** Something that came in, not a step done here; `open` shows its record, when it has one. */
  readonly news?:
    | {
        /** A second line: who answered, on which record, in what words. */
        readonly detail?: string | undefined;
        readonly open?: (() => void) | undefined;
      }
    | undefined;
  /** Something to act on rather than a step done: it stays as long as one with Batalkan. */
  readonly long?: boolean | undefined;
}

export type ToastNoteTone = 'success' | 'neutral' | 'danger';

/** The toast on screen, with what a press of Batalkan, its close and its timing out do. */
export interface ShownToast {
  readonly key: number;
  readonly message: string;
  readonly detail: string | undefined;
  readonly tone: ToastNoteTone;
  /** Batalkan, when the step can be taken back. */
  readonly undo: (() => void) | undefined;
  /** "Lihat", for news with a record to open; the toast goes as it opens. */
  readonly open: (() => void) | undefined;
  /** Whether the reverse is being recorded right now. */
  readonly undoing: boolean;
  /** The reverse failed: the error, for the host to name. */
  readonly failed: unknown;
  readonly dismiss: () => void;
}

interface ToastContextValue {
  readonly show: ((offer: ToastOffer) => void) | null;
  readonly shown: readonly ShownToast[];
  readonly scope: ((id: number, subject: string | null, over: boolean) => void) | null;
}

const ToastContext = createContext<ToastContextValue>({ show: null, shown: [], scope: null });

interface Scope {
  readonly subject: string;
  /** A step or task dialog over the screen, not a record on it. */
  readonly over: boolean;
}

interface Held {
  readonly key: number;
  /** The place it belongs to: the one on screen once the step that raised it has landed. */
  readonly place: string | null;
  /** The step or task open when it took its place (null on the page itself). */
  readonly over: string | null;
  readonly offer: ToastOffer;
  readonly undoing: boolean;
  readonly failed: unknown;
}

/** Each toast goes after its own window; while its reverse is being recorded it waits for that. */
function Expiry({
  held,
  drop,
}: {
  readonly held: Held;
  readonly drop: (key: number) => void;
}): null {
  const { key, undoing, failed } = held;
  const { undo, news, long } = held.offer;
  const lasts =
    news !== undefined ? NEWS_MS : undo === undefined && long !== true ? TOAST_MS : UNDO_WINDOW_MS;
  useEffect(() => {
    if (undoing) return;
    const timer = setTimeout(() => drop(key), lasts);
    return () => clearTimeout(timer);
  }, [key, undoing, failed, lasts, drop]);
  return null;
}

export function ToastProvider({
  place = '',
  children,
}: {
  /** The place on screen; moving to another drops the toasts raised in the one left. */
  readonly place?: string | undefined;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const [held, setHeld] = useState<readonly Held[]>([]);
  const keyRef = useRef(0);
  // The records shown, by the screen that names each. Kept in a ref the screens set in a layout
  // effect, so a toast raised in the same commit that changes the record lands on the new one.
  const scopesRef = useRef(new Map<number, Scope>());
  const [scopeVersion, scopeChanged] = useReducer((n: number) => n + 1, 0);
  const scope = useCallback((id: number, subject: string | null, over: boolean) => {
    const scopes = scopesRef.current;
    if ((scopes.get(id)?.subject ?? null) === subject) return;
    if (subject === null) scopes.delete(id);
    else scopes.set(id, { subject, over });
    scopeChanged();
  }, []);

  const show = useCallback((offer: ToastOffer) => {
    keyRef.current += 1;
    const next: Held = {
      key: keyRef.current,
      place: null,
      over: null,
      offer,
      undoing: false,
      failed: undefined,
    };
    const touched = new Set(offer.subjects ?? []);
    // Only a toast with Batalkan still to offer, or a failed one still to read, stays under a new
    // one: three counts in a row leave one "Stok dikoreksi.", never three.
    // One whose reverse is being recorded stays whatever comes: it still has to say how that went.
    setHeld((current) => {
      const kept = [
        ...current
          .map((toast) =>
            toast.offer.undo !== undefined &&
            !toast.undoing &&
            (toast.offer.subjects ?? []).some((id) => touched.has(id))
              ? { ...toast, offer: { ...toast.offer, undo: undefined } }
              : toast,
          )
          .filter(
            (toast) =>
              toast.offer.undo !== undefined ||
              toast.offer.news !== undefined ||
              toast.failed !== undefined ||
              toast.undoing,
          ),
        next,
      ];
      while (kept.length > TOAST_STACK) {
        const oldest = kept.findIndex((toast) => !toast.undoing);
        kept.splice(oldest === -1 ? 0 : oldest, 1);
      }
      return kept;
    });
  }, []);

  // A new toast takes the place on screen once its step has landed, so a step that closes as it
  // says it is done (back to the list) leaves its note, and Batalkan, on the list. Moving on drops
  // it, unless its reverse is being recorded: whether that went through is said wherever they are.
  // A step or task dialog opening over the screen drops the screen's toasts, while one raised in
  // that step stays to land on the screen beneath when it closes.
  useEffect(() => {
    const scopes = [...scopesRef.current].sort(([a], [b]) => a - b).map(([, s]) => s);
    const where = [place, ...scopes.filter((s) => !s.over).map((s) => s.subject)].join('\u0000');
    const over =
      scopes
        .filter((s) => s.over)
        .map((s) => s.subject)
        .join('\u0000') || null;
    // A place may name its record in its own words ("board:<id>"), so it is looked for within.
    const travels = (toast: Held): boolean =>
      toast.place === null && toast.offer.lands !== undefined && !where.includes(toast.offer.lands);
    const stays = (toast: Held): boolean =>
      toast.offer.news !== undefined ||
      travels(toast) ||
      (toast.place === where && (over === null || toast.over === over));
    if (held.every(stays)) return;
    setHeld((current) =>
      current
        .map((toast) =>
          (toast.place === null && !travels(toast)) || toast.undoing
            ? { ...toast, place: where, over }
            : toast,
        )
        .filter(stays),
    );
  }, [held, place, scopeVersion]);

  const drop = useCallback((key: number) => {
    setHeld((current) => current.filter((toast) => toast.key !== key));
  }, []);

  const shown = useMemo(
    (): readonly ShownToast[] =>
      held.map((toast): ShownToast => {
        const { key, offer } = toast;
        const reverse = offer.undo;
        const opens = offer.news?.open;
        const patch = (change: Partial<Held>): void =>
          setHeld((current) => current.map((t) => (t.key === key ? { ...t, ...change } : t)));
        return {
          key,
          message: offer.message,
          detail: offer.news?.detail,
          tone: offer.tone ?? 'success',
          undoing: toast.undoing,
          failed: toast.failed,
          dismiss: () => drop(key),
          open:
            opens === undefined
              ? undefined
              : () => {
                  drop(key);
                  opens();
                },
          undo:
            reverse === undefined
              ? undefined
              : () => {
                  if (toast.undoing) return;
                  patch({ undoing: true });
                  reverse().then(
                    () => drop(key),
                    (error: unknown) => patch({ undoing: false, failed: error }),
                  );
                },
        };
      }),
    [held, drop],
  );

  const value = useMemo(() => ({ show, shown, scope }), [show, shown, scope]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      {held.map((toast) => (
        <Expiry key={toast.key} held={toast} drop={drop} />
      ))}
    </ToastContext.Provider>
  );
}

/**
 * Show a toast; null outside a `ToastProvider` (a screen drawn on its own in a test), where the
 * screen keeps the note itself (`useDoneNote`).
 */
export function useToast(): ((offer: ToastOffer) => void) | null {
  return useContext(ToastContext).show;
}

let scopeIds = 0;

/**
 * The record a screen shows within its place (the person open in Gaji, the part open in Barang);
 * null while it shows none. Changing it drops the toasts raised about the record left, as moving
 * to another screen does.
 */
export function useToastScope(subject: string | null, options?: { readonly over?: boolean }): void {
  const scope = useContext(ToastContext).scope;
  const over = options?.over === true;
  const [id] = useState(() => (scopeIds += 1));
  useLayoutEffect(() => {
    if (scope === null) return;
    scope(id, subject, over);
    return () => scope(id, null, over);
  }, [scope, id, subject, over]);
}

/** For the host that draws them: the toasts showing now, oldest first. */
export function useShownToasts(): readonly ShownToast[] {
  return useContext(ToastContext).shown;
}

/**
 * What a screen says when a step is done: a toast in the apps, or, drawn on its own without a
 * provider, a note the screen shows itself (`note`). `say(null)` clears the screen's own note.
 * A note kept as a message key is put in words by `words`.
 */
export function useDoneNote(): DoneNote<string>;
export function useDoneNote<T>(words: (note: T) => string): DoneNote<T>;
export function useDoneNote<T>(words?: (note: T) => string): DoneNote<T> {
  const show = useToast();
  const [note, setNote] = useState<T | null>(null);
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const say = useCallback(
    (
      message: T | null,
      undo?: () => Promise<void>,
      subjects?: readonly string[],
      tone?: ToastNoteTone,
      lands?: string,
    ) => {
      if (show === null || message === null) {
        setNote(message);
        return;
      }
      setNote(null);
      const put = wordsRef.current;
      show({
        message: put === undefined ? String(message) : put(message),
        undo,
        subjects,
        tone,
        lands,
      });
    },
    [show],
  );
  return { note, say };
}

export interface DoneNote<T> {
  readonly note: T | null;
  /** `subjects`: the records the step changed; `lands`: whose page it opens (see `ToastOffer`). */
  readonly say: (
    message: T | null,
    undo?: () => Promise<void>,
    subjects?: readonly string[],
    tone?: ToastNoteTone,
    lands?: string,
  ) => void;
}
