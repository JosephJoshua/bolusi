// Thumbnails for module screens (06 §6): the ref a renderer resolves, the states it can be in, and
// the hook that loads one. The loader is the platform's media client, bound by apps/mobile.
import { useEffect, useRef, useState } from 'react';

import type { ThumbnailRef } from '@bolusi/schemas';

/** What a renderer hands the media client to resolve one attachment; defined in schemas (06 §6). */
export type { ThumbnailRef };

/** One image attachment, resolved for display (06-media-pipeline §6 `RenderableMedia`, screen view). */
export type ThumbnailState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly uri: string }
  /** api/03 §8: a 404 is expected + transient — the op may precede the media. */
  | { readonly kind: 'unavailable' }
  /** 06 §6: two fetches disagreed with the signed hash — never shown, always a distinct state. */
  | { readonly kind: 'mismatch' };

/** Resolves a ref through the media client; bound once per module runtime by apps/mobile. */
export type ThumbnailLoader = (ref: ThumbnailRef) => Promise<ThumbnailState>;

const ABSENT: ThumbnailState = { kind: 'unavailable' };
const LOADING: ThumbnailState = { kind: 'loading' };

/** How long after a file was not there it is asked for again, each time; then it is left. */
const TRY_AGAIN_MS = [5_000, 20_000, 60_000, 180_000];

/**
 * Resolve an attachment to a displayable, hash-verified thumbnail (06 §6 via the media client).
 * `null` ref ⇒ there is no attachment and nothing loads. A resolver throw degrades to
 * `unavailable` (api/03 §8: a missing photo is transient, never an error the whole screen dies on),
 * which is asked for again a few times while it is on screen, and at once when `arrival` changes.
 *
 * A throw must NEVER degrade to `ready`, and a `mismatch` must never be softened into `unavailable`:
 * both would render bytes, or the absence of a complaint, where 06 §6 requires a distinct and
 * visible failure.
 */
export function useThumbnailState(
  load: ThumbnailLoader,
  ref: ThumbnailRef | null,
  /** Changes when the file is known to have reached the server. */
  arrival: unknown = null,
): ThumbnailState {
  // The identity the effect depends on. An object literal rebuilt each render would re-run the
  // effect (and re-fetch) on every parent re-render; the fields ARE the identity.
  const refKey =
    ref === null
      ? null
      : ref.kind === 'signed'
        ? `s:${ref.mediaId}:${ref.sha256}`
        : `l:${ref.mediaId}`;
  // Kept with the attachment it is of, so one just named reads as loading, not as the last one did.
  const [settled, setSettled] = useState<{
    readonly key: string;
    readonly state: ThumbnailState;
  }>();
  const refRef = useRef(ref);
  refRef.current = ref;
  const loadRef = useRef(load);
  loadRef.current = load;
  /** The attachment on show: its arrival changes nothing. */
  const readyKey = useRef<string | null>(null);

  useEffect(() => {
    const current = refRef.current;
    if (current === null || refKey === null) {
      readyKey.current = null;
      setSettled(undefined);
      return;
    }
    if (readyKey.current === refKey) return;
    readyKey.current = null;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (resolved: ThumbnailState, attempt: number): void => {
      if (!active) return;
      if (resolved.kind === 'ready') readyKey.current = refKey;
      setSettled({ key: refKey, state: resolved });
      const wait = TRY_AGAIN_MS[attempt];
      // Only a signed file is on the server; a local one that is gone does not come back.
      if (resolved.kind === 'unavailable' && current.kind === 'signed' && wait !== undefined) {
        timer = setTimeout(() => ask(attempt + 1), wait);
      }
    };
    const ask = (attempt: number): void => {
      loadRef.current(current).then(
        (resolved) => settle(resolved, attempt),
        () => settle({ kind: 'unavailable' }, attempt),
      );
    };
    setSettled(undefined);
    ask(0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [refKey, arrival]);

  if (refKey === null) return ABSENT;
  return settled?.key === refKey ? settled.state : LOADING;
}
