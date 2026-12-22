// The PC's way out of the app. Practice holds it back (shared/outside.ts).
import { heldInPractice } from '../../shared/outside.js';

/** Opens a link in the browser or the app that answers it: WhatsApp, a map. */
export function openLink(url: string): void {
  if (heldInPractice('message')) return;
  window.open(url, '_blank', 'noopener');
}
