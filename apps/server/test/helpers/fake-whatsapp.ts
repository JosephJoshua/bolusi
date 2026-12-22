// WhatsApp faked at its port: it keeps what it was asked to send and answers as told.
import type {
  WhatsAppConnectionRef,
  WhatsAppPort,
  WhatsAppTemplateMessage,
} from '../../src/whatsapp/port.js';

export class FakeWhatsApp implements WhatsAppPort {
  readonly sent: (WhatsAppTemplateMessage & { readonly connectionId: string })[] = [];
  /** Thrown instead of an answer, after the message was taken in. */
  error: Error | null = null;
  /** Runs before the answer, as an event that overtakes it would. */
  beforeAnswer: ((message: WhatsAppTemplateMessage) => Promise<void>) | null = null;

  async sendTemplate(
    { id: connectionId }: WhatsAppConnectionRef,
    message: WhatsAppTemplateMessage,
  ): Promise<string> {
    this.sent.push({ ...message, connectionId });
    await this.beforeAnswer?.(message);
    if (this.error !== null) throw this.error;
    return `wamid.${message.reference}`;
  }
}
