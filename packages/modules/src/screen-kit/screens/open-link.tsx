// The phone's ways out of the app. Practice holds them back (shared/outside.ts).
import { Linking, Share } from 'react-native';

import { heldInPractice } from '../../shared/outside.js';

/** Opens a link in the app that answers it: WhatsApp, the dialler, a map. Rejects when none does. */
export async function openLink(url: string): Promise<void> {
  if (heldInPractice('message')) return;
  await Linking.openURL(url);
}

/** The share sheet with a message. */
export async function shareText(message: string): Promise<void> {
  if (heldInPractice('message')) return;
  await Share.share({ message });
}
