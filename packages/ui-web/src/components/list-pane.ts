/* eslint-disable no-restricted-syntax -- the one place these classes are written */
// The one rule for a list with a record's pane beside it, on every page that opens one: from 960 px
// of room the pane stands beside the list; narrower, it covers the whole list until it is closed,
// never half of it. Pages use these classes instead of their own breakpoints.

/** The page's box around the list and its pane, which slides in from past the page's side: clipped there. */
export function listPaneGrid(paneOpen: boolean): string {
  return paneOpen
    ? 'relative grid min-h-0 flex-1 overflow-x-clip grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] @[960px]:grid-cols-[minmax(0,1fr)_clamp(400px,38%,600px)]'
    : 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]';
}

/**
 * The pane itself, with its surface and its line to the list; over the list when there is no room
 * beside it. Its content keeps the page's own side padding (24 px), so there its name stands under
 * the page's title, and the page's search and buttons, which are about the list, wait until it
 * closes (`.page-header` in theme.css).
 */
export const LIST_PANE =
  'list-pane absolute inset-0 z-10 flex min-h-0 animate-pane-in flex-col border-border bg-surface @[960px]:static @[960px]:border-l';
