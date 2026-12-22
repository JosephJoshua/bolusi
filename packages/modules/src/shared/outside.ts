// What leaves the app: a message handed to WhatsApp, a call, a share sheet, a map. Screens reach
// out only through `openLink` and `shareText` (the phone's and the PC's own), which ask here first,
// so practice can never write to a real customer.

/** What practice held back, for the practice bar to say. */
export type HeldOutside = 'message' | 'print';

let practising: ((held: HeldOutside) => void) | null = null;

/** From here on nothing leaves the app; `onHeld` hears what would have. Returns the way back. */
export function holdOutside(onHeld: (held: HeldOutside) => void): () => void {
  practising = onHeld;
  return () => {
    if (practising === onHeld) practising = null;
  };
}

/** True while practising, after telling the practice bar what was held back. */
export function heldInPractice(held: HeldOutside): boolean {
  if (practising === null) return false;
  practising(held);
  return true;
}
