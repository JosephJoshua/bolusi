// The PC's way out of the app. Practice holds it back (shared/outside.ts).
import { heldInPractice } from '../../shared/outside.js';

/** Opens a link in the browser or the app that answers it: WhatsApp, a map. */
export function openLink(url: string): void {
  if (heldInPractice('message')) return;
  window.open(url, '_blank', 'noopener');
}

/** Shows a file in a tab of its own; false where the browser held it back. */
export function openInTab(file: Blob): boolean {
  if (heldInPractice('message')) return true;
  const url = URL.createObjectURL(file);
  // Kept a while: the new tab reads it after this returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return window.open(url, '_blank') !== null;
}
