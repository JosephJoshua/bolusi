// "Nomor WhatsApp" in Settings (product-scope.md): linking the number the store sends from, its own or
// the main owner's own WhatsApp, through Dualhook, for the main owner. Everything is asked of the server live and nothing is kept on the
// device: the server makes the address and checks the key (apps/server/src/whatsapp/linking.ts).
// The phone's and the PC's screens draw the same steps from here, over
// `useWhatsAppNumber` (whatsapp-number-hook.tsx).
import { formatPhone } from '@bolusi/i18n';
import type { OwnWhatsApp, WhatsAppNumber } from '@bolusi/schemas';

import { tn, type RepairKey } from './i18n.js';

export const DUALHOOK_SITE = 'https://dualhook.com/';
export const WHATSAPP_WEB = 'https://web.whatsapp.com/';

export type NumberFailure =
  | 'offline'
  | 'denied'
  | 'badNumber'
  | 'taken'
  | 'inUse'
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
  inUse: 'repair.number.failure.inUse',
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
  | {
      readonly kind: 'done';
      readonly number: WhatsAppNumber | null;
      /** The asker's own WhatsApp, linked for other stores only. */
      readonly own: OwnWhatsApp | null;
    }
  | { readonly kind: 'failed'; readonly reason: NumberFailure };

/** The server calls about this store's number. Each rejects only when the approval PIN is needed. */
export interface WhatsAppNumberPort {
  read(): Promise<NumberOutcome>;
  /** Starts linking the store's or one's own number, or corrects it before it is heard from. */
  begin(phoneNumber: string, personal: boolean): Promise<NumberOutcome>;
  saveKey(id: string, apiKey: string): Promise<NumberOutcome>;
  /** This store stops using the number, which ends the link once no store does. */
  unlink(id: string): Promise<NumberOutcome>;
}

/** Whose number it is: the store's, or the own WhatsApp of the owner linking it. */
export type NumberKind = 'store' | 'mine';

/** `628111222333` as people write it, its hyphens holding it on one line inside a sentence. */
export const shownNumber = (digits: string): string =>
  formatPhone(digits).replaceAll('-', '\u2011');

export type NumberStatus = 'notLinked' | 'linked' | 'broken';
export const numberStatus = ({ step, healthy }: WhatsAppNumber): NumberStatus =>
  step !== 'linked' ? 'notLinked' : healthy ? 'linked' : 'broken';

export type LinkChange = 'phone' | 'pc' | 'reads' | 'sends';

/** What linking changes, said before it starts. */
export function linkChanges(
  kind: NumberKind,
): readonly { readonly key: LinkChange; readonly title: string; readonly text: string }[] {
  const mine = kind === 'mine';
  return [
    {
      key: 'reads',
      title: tn(mine ? 'repair.number.change.myReads' : 'repair.number.change.reads'),
      text: tn(mine ? 'repair.number.change.myReadsText' : 'repair.number.change.readsText'),
    },
    ...(mine
      ? [
          {
            key: 'sends' as const,
            title: tn('repair.number.change.mySends'),
            text: tn('repair.number.change.mySendsText'),
          },
        ]
      : []),
    {
      key: 'phone',
      title: tn('repair.number.change.phone'),
      text: tn('repair.number.change.phoneText'),
    },
    { key: 'pc', title: tn('repair.number.change.pc'), text: tn('repair.number.change.pcText') },
  ];
}

/** What the scan at Dualhook asks, and what its wait is for: one's own old chats may stay unshared. */
export const scanText = ({ whose }: WhatsAppNumber): string =>
  tn(whose === 'mine' ? 'repair.number.step.myScanText' : 'repair.number.step.scanText');
export const waitText = ({ whose }: WhatsAppNumber): string =>
  tn(whose === 'mine' ? 'repair.number.step.myWaitText' : 'repair.number.step.waitText');

/** What is true of the number, each under its name. */
export function numberFacts(number: WhatsAppNumber): readonly {
  readonly key: 'readers' | 'alsoFor' | 'sends';
  readonly label: string;
  readonly value: string;
}[] {
  const { whose, personName, otherStores, step } = number;
  const readers = {
    store: tn('repair.number.readersStore'),
    mine: tn('repair.number.readersMine'),
    colleague: tn('repair.number.readersColleague', { name: personName ?? '' }),
  };
  return [
    { key: 'readers', label: tn('repair.number.readers'), value: readers[whose] },
    ...(otherStores.length === 0
      ? []
      : [
          {
            key: 'alsoFor' as const,
            label: tn('repair.number.alsoFor'),
            value: otherStores.join(', '),
          },
        ]),
    ...(step === 'linked'
      ? [
          {
            key: 'sends' as const,
            label: tn('repair.number.sends'),
            value: tn('repair.number.sendsText'),
          },
        ]
      : []),
  ];
}

/** Whose own WhatsApp it is, said under the number; null for the store's. */
export const numberOwner = ({ whose, personName }: WhatsAppNumber): string | null =>
  whose === 'store'
    ? null
    : whose === 'mine'
      ? tn('repair.number.ownerMine')
      : tn('repair.number.ownerColleague', { name: personName ?? '' });

/** What picking one's own WhatsApp means: the number that is linked already, or who reads it. */
export const mineHint = (own: OwnWhatsApp | null): string =>
  own === null
    ? tn('repair.number.whoseMineHint')
    : tn('repair.number.whoseMineLinked', { phone: shownNumber(own.phoneNumber) });

/** Ending the link, giving up on making it, or this store leaving a number others still use. */
export function endingWords({ step, otherStores }: WhatsAppNumber): {
  readonly action: string;
  readonly title: string;
  readonly text: string;
} {
  if (otherStores.length > 0) {
    return {
      action: tn('repair.number.leave'),
      title: tn('repair.number.leaveTitle'),
      text: tn('repair.number.leaveText', { stores: otherStores.join(', ') }),
    };
  }
  return step === 'linked'
    ? {
        action: tn('repair.number.unlink'),
        title: tn('repair.number.unlinkTitle'),
        text: tn('repair.number.unlinkText'),
      }
    : {
        action: tn('repair.number.stop'),
        title: tn('repair.number.stopTitle'),
        text: tn('repair.number.stopText'),
      };
}

/**
 * Opening WhatsApp on the PC again. Linking signs every PC out, so these steps come after it, and
 * WhatsApp for Windows does not open again: WhatsApp Web takes its place.
 */
export const webSteps = () =>
  (['open', 'menu', 'scan'] as const).map((key) => tn(`repair.number.webSteps.${key}`));

/** Finding the number's key at Dualhook from a phone: Dualhook's page is on a PC, so the key is pasted in Bolusi there or typed here. */
export const phoneKeySteps = () =>
  (['openPc', 'menu', 'makeKey', 'bring'] as const).map((key) =>
    tn(`repair.number.keyStep.${key}`),
  );

/** Finding the number's key at Dualhook on the PC, once it was heard from. */
export const keySteps = () =>
  (['menu', 'make'] as const).map((key) => tn(`repair.number.keyStep.${key}`));

/** The two texts Dualhook asks for, each under the name its field has there. */
export const setupText = (setup: NonNullable<WhatsAppNumber['setup']>): string =>
  [
    `${tn('repair.number.address')}:\n${setup.address}`,
    `${tn('repair.number.token')}:\n${setup.verifyToken}`,
  ].join('\n\n');
