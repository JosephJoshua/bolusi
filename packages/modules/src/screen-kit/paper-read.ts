// What reading a photo of paper with the server's AI comes to, for the hook that asks
// (`paper-pages.tsx`) and for the plain rules each form keeps beside it.

/** What asking the server to read one photo came to. */
export type PaperReadOutcome<R> =
  | { readonly kind: 'read'; readonly result: R }
  | { readonly kind: 'notYet' }
  | { readonly kind: 'budget' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'denied' };

/**
 * Whether a photo was too poor to read: not one of its lines could be read surely, so taking it
 * again beats checking each. A lone hard line says nothing of its photo.
 */
export const poorPhoto = (lines: readonly { readonly sure: boolean }[]): boolean =>
  lines.length > 1 && lines.every((line) => !line.sure);

/** Where one page's reading stands. */
export type PaperPageStage =
  | 'reading'
  | 'read'
  /** The model found nothing to read: not this paper, or too unclear. */
  | 'empty'
  /** The server has not got the photo in the wait: to read again later. */
  | 'later'
  /** The person went on without it while the server was still reading: to read again later. */
  | 'stopped'
  | 'budget'
  | 'unavailable'
  | 'denied';
