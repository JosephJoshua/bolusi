/* eslint-disable no-restricted-syntax -- the one place these classes are written */
// The one rule for a list with a record's pane beside it (the board, Perlu dicek, Barang, Belanja,
// Kiriman): from 960 px of room the pane stands beside the list; narrower, it covers the whole list
// until it is closed, never half of it. Pages use these classes instead of their own breakpoints.

/** The page's box around the list and its pane. */
export function listPaneGrid(paneOpen: boolean): string {
  return paneOpen
    ? 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] @[960px]:grid-cols-[minmax(0,1fr)_clamp(400px,38%,600px)]'
    : 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]';
}

/** The pane itself: over the list when there is no room beside it. */
export const LIST_PANE = 'absolute inset-0 z-10 flex animate-pane-in flex-col @[960px]:static';

/**
 * A pane of a set width beside a whole page, header included (a sale, a quote, a booking). A window
 * too narrow for both, such as half a laptop's screen, gives it the page; its parent is `relative`.
 */
export const SIDE_PANE =
  'absolute inset-0 z-10 flex flex-col border-border bg-surface lg:static lg:w-[360px] lg:shrink-0 lg:border-l xl:w-[400px]';
