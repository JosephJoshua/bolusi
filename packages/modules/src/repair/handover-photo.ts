// What the server's look at a handover photo came to, as the device hears it (docs/ai.md,
// "Handover photo check"): the verdict, `notYet` while the photo has not uploaded, or null when
// there is no answer to give (no connection to AI, no intake photo to hold it against).
import type { HandoverPhotoVerdict } from '@bolusi/schemas';

export type HandoverPhotoAnswer = HandoverPhotoVerdict | 'notYet' | null;
