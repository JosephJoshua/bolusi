// How often a busy chat may notify someone's own phone (api/04-push §6). Google passes on a burst of
// 20 notifications of one app to one phone, then one every three minutes, and silently drops or
// delays the rest: approvals and reminders share that allowance. So one chat notifies at most once
// in `CHAT_WINDOW_MS`, what comes meanwhile goes out as one notification when it ends (the newest
// message), and chats never use the last of the allowance.
import type { ReceiptScheduler } from './receipts.js';

/** One notification per chat and phone in this time, then one with the newest that came meanwhile. */
export const CHAT_WINDOW_MS = 30_000;

/** Google's allowance to one phone: this many at once, and one more every `REFILL_MS`. */
export const PHONE_BURST = 20;
export const REFILL_MS = 3 * 60_000;

/** What a group's messages leave for messages to the person alone, and these for everything else. */
const LEFT_BY_GROUPS = 10;
const LEFT_BY_PERSONAL = 5;

/** A message to tell one phone of. */
export interface ChatNotice {
  readonly deviceId: string;
  readonly conversationId: string;
  readonly seq: number;
  /** It names the person, is a task for them or an announcement: it does not wait for the window. */
  readonly named: boolean;
  /** One to one, or `named`: may go when a group's messages wait for the allowance. */
  readonly personal: boolean;
  /** Tells it as things stand by then; false when there was nothing left to tell. */
  tell(): Promise<boolean>;
}

interface Clock {
  readonly now: () => number;
  readonly scheduler: ReceiptScheduler;
}

interface Phone {
  left: number;
  countedAt: number;
  readonly chats: Map<string, { toldAt: number; waiting: ChatNotice[]; timed: boolean }>;
}

export class ChatPacer {
  readonly #phones = new Map<string, Phone>();

  /** Whether the notice goes out now. If not, it is kept, and the newest kept one goes out later. */
  admit(notice: ChatNotice, clock: Clock): boolean {
    const now = clock.now();
    this.#forgetIdle(now);
    const phone = this.#phone(notice.deviceId, now);
    const chat = phone.chats.get(notice.conversationId) ?? {
      toldAt: Number.NEGATIVE_INFINITY,
      waiting: [],
      timed: false,
    };
    phone.chats.set(notice.conversationId, chat);
    if (this.#waitOf(phone, notice, now) <= 0) {
      phone.left -= 1;
      chat.toldAt = now;
      // One notification to a chat: this one takes the place of what came before it.
      chat.waiting = chat.waiting.filter((one) => one.seq > notice.seq);
      return true;
    }
    chat.waiting.push(notice);
    this.#time(notice.deviceId, notice.conversationId, clock);
    return false;
  }

  /** How long until the notice may go; 0 or less when it may now. */
  #waitOf(phone: Phone, notice: ChatNotice, now: number): number {
    const chat = phone.chats.get(notice.conversationId);
    const window = notice.named || chat === undefined ? 0 : chat.toldAt + CHAT_WINDOW_MS - now;
    const keep = notice.personal ? LEFT_BY_PERSONAL : LEFT_BY_GROUPS;
    return Math.max(window, Math.ceil((keep + 1 - phone.left) * REFILL_MS));
  }

  /** Tells what waits in the chat once it may, unless a timer for that runs already. */
  #time(deviceId: string, conversationId: string, clock: Clock): void {
    const phone = this.#phone(deviceId, clock.now());
    const chat = phone.chats.get(conversationId);
    if (chat === undefined || chat.timed) return;
    const next = first(chat.waiting);
    if (next === undefined) return;
    chat.timed = true;
    const wait = Math.max(1, this.#waitOf(phone, next, clock.now()));
    clock.scheduler.schedule(wait, async () => {
      chat.timed = false;
      const now = clock.now();
      const due = first(chat.waiting);
      if (due !== undefined && this.#waitOf(this.#phone(deviceId, now), due, now) <= 0) {
        const waiting = chat.waiting;
        chat.waiting = [];
        chat.toldAt = now;
        phone.left -= 1;
        let told = false;
        // The newest may be read or deleted by now, and one before it still new to them.
        for (let one = first(waiting); one !== undefined && !told; one = first(waiting)) {
          waiting.splice(waiting.indexOf(one), 1);
          told = await one.tell();
        }
        if (!told) phone.left += 1;
      }
      this.#time(deviceId, conversationId, clock);
    });
  }

  #phone(deviceId: string, now: number): Phone {
    const known = this.#phones.get(deviceId);
    if (known === undefined) {
      const fresh: Phone = { left: PHONE_BURST, countedAt: now, chats: new Map() };
      this.#phones.set(deviceId, fresh);
      return fresh;
    }
    known.left = Math.min(PHONE_BURST, known.left + Math.max(0, now - known.countedAt) / REFILL_MS);
    known.countedAt = now;
    return known;
  }

  /** A phone with its whole allowance and nothing waiting is as one never seen. */
  #forgetIdle(now: number): void {
    for (const [deviceId, phone] of this.#phones) {
      const full = phone.left + (now - phone.countedAt) / REFILL_MS >= PHONE_BURST;
      if (full && [...phone.chats.values()].every((chat) => chat.waiting.length === 0)) {
        this.#phones.delete(deviceId);
      }
    }
  }
}

/** What goes first of what waits: one that names the person, else the newest. */
function first(waiting: readonly ChatNotice[]): ChatNotice | undefined {
  return [...waiting].sort((a, b) => Number(b.named) - Number(a.named) || b.seq - a.seq)[0];
}
