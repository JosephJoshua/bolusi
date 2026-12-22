// What Bolusi needs from whoever carries its WhatsApp messages, in Bolusi's words: no partner's
// names or JSON pass this line, and tests swap in a fake.

/** Why a message was not delivered. `tryLater` is the only one worth sending again unchanged. */
export type WhatsAppFailure =
  /** The number has no WhatsApp, or WhatsApp could not deliver to it. */
  | 'unreachable'
  /** The template is not approved, paused, or its values do not fit. */
  | 'template'
  /** WhatsApp no longer accepts messages from the store's number. */
  | 'connection'
  /** The account's payment method is missing or was refused. */
  | 'payment'
  | 'tryLater'
  | 'other';

export interface WhatsAppTemplateMessage {
  /** Bolusi's id for the message, for a carrier that hands it back with delivery events. */
  readonly reference: string;
  /** Country code first, digits only (`whatsAppNumber` in modules shared/whatsapp.ts). */
  readonly to: string;
  readonly template: string;
  /** The template's language, `id` or `en`. */
  readonly language: string;
  /** The template's values, in order. */
  readonly values: readonly string[];
}

/** The carrier said no: the message was certainly not sent. */
export class WhatsAppRefusal extends Error {
  constructor(readonly failure: WhatsAppFailure) {
    super(`WhatsApp refused: ${failure}`);
    this.name = 'WhatsAppRefusal';
  }
}

/** A connected number, and the business it belongs to. */
export interface WhatsAppConnectionRef {
  readonly tenantId: string;
  readonly id: string;
}

export interface WhatsAppPort {
  /**
   * Sends an approved template from a connected number and returns WhatsApp's id for the message.
   * Throws `WhatsAppRefusal` only when the message was certainly not sent; any other error means
   * nobody knows, so it is never sent a second time.
   */
  sendTemplate(
    connection: WhatsAppConnectionRef,
    message: WhatsAppTemplateMessage,
  ): Promise<string>;
}
