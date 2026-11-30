// What reading a photo of paper with the server's AI comes to, for the hook that asks
// (`paper-pages.tsx`) and for the plain rules each form keeps beside it.

/** What asking the server to read one photo came to. */
export type PaperReadOutcome<R> =
  | { readonly kind: 'read'; readonly result: R }
  | { readonly kind: 'notYet' }
  | { readonly kind: 'budget' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'denied' };

/** Where one page's reading stands. */
export type PaperPageStage =
  | 'reading'
  | 'read'
  /** The model found nothing to read: not this paper, or too unclear. */
  | 'empty'
  /** The server has not got the photo in the wait: to read again later. */
  | 'later'
  | 'budget'
  | 'unavailable'
  | 'denied';
