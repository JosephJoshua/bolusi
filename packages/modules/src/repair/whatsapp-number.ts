// "Nomor WhatsApp toko" in Settings (product-scope.md): linking the store's own number through
// Dualhook, for the main owner. Everything is asked of the server live and nothing is kept on the
// device: the server makes the address and checks the key (apps/server/src/whatsapp/linking.ts).
// The phone's and the PC's screens draw the same steps from here, over
// `useWhatsAppNumber` (whatsapp-number-hook.tsx).
import { formatPhone } from '@bolusi/i18n';
import type { WhatsAppNumber } from '@bolusi/schemas';

import { tn, type RepairKey } from './i18n.js';

export const DUALHOOK_SITE = 'https://dualhook.com/';
export const WHATSAPP_WEB = 'https://web.whatsapp.com/';

export type NumberFailure =
  | 'offline'
  | 'denied'
  | 'badNumber'
  | 'taken'
  | 'notHeard'
  | 'keyRefused'
  | 'unavailable'
  | 'notReady'
  | 'changed'
  | 'slow'
  | 'needsPin'
  | 'unexpected';

export const NUMBER_FAILURE_KEY: Readonly<Record<NumberFailure, RepairKey>> = {
  offline: 'repair.number.failure.offline',
  denied: 'repair.number.failure.denied',
  badNumber: 'repair.number.failure.badNumber',
  taken: 'repair.number.failure.taken',
  notHeard: 'repair.number.failure.notHeard',
  keyRefused: 'repair.number.failure.keyRefused',
  unavailable: 'repair.number.failure.unavailable',
  notReady: 'repair.number.failure.notReady',
  changed: 'repair.number.failure.changed',
  slow: 'repair.number.failure.slow',
  needsPin: 'repair.number.failure.needsPin',
  unexpected: 'repair.number.failure.unexpected',
};

export type NumberOutcome =
  | { readonly kind: 'done'; readonly number: WhatsAppNumber | null }
  | { readonly kind: 'failed'; readonly reason: NumberFailure };

/** The server calls about this store's number. Each rejects only when the approval PIN is needed. */
export interface WhatsAppNumberPort {
  read(): Promise<NumberOutcome>;
  /** Starts linking a number, or corrects it before it is heard from. */
  begin(phoneNumber: string): Promise<NumberOutcome>;
  saveKey(id: string, apiKey: string): Promise<NumberOutcome>;
  unlink(id: string): Promise<NumberOutcome>;
}

/** `628111222333` as people write it, its hyphens holding it on one line inside a sentence. */
export const shownNumber = (digits: string): string =>
  formatPhone(digits).replaceAll('-', '\u2011');

export type NumberStatus = 'notLinked' | 'linked' | 'broken';
export const numberStatus = ({ step, healthy }: WhatsAppNumber): NumberStatus =>
  step !== 'linked' ? 'notLinked' : healthy ? 'linked' : 'broken';

/** What linking changes, said before it starts. */
export const linkChanges = () =>
  (['phone', 'pc', 'reads'] as const).map((key) => ({
    key,
    title: tn(`repair.number.change.${key}`),
    text: tn(`repair.number.change.${key}Text`),
  }));

/**
 * Opening WhatsApp on the PC again. Linking signs every PC out, so these steps come after it, and
 * WhatsApp for Windows does not open again: WhatsApp Web takes its place.
 */
export const webSteps = () =>
  (['open', 'menu', 'scan'] as const).map((key) => tn(`repair.number.webSteps.${key}`));

/** Finding the number's key at Dualhook, once it was heard from. */
export const keySteps = () =>
  (['menu', 'make'] as const).map((key) => tn(`repair.number.keyStep.${key}`));

/** The two texts Dualhook asks for, each under the name its field has there. */
export const setupText = (setup: NonNullable<WhatsAppNumber['setup']>): string =>
  [
    `${tn('repair.number.address')}:\n${setup.address}`,
    `${tn('repair.number.token')}:\n${setup.verifyToken}`,
  ].join('\n\n');
