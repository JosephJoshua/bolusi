// Notification-tap routing (api/04-push §4/§6) — the production side of the deep-link that
// `resolvePushRoute` (@bolusi/device/push/routes) resolves.
//
// TWO PIECES, both Node-safe (no `expo-notifications` import — the native listener is a PORT, bound at
// index.ts):
//   1. `PushRouterPort` — the seam over `addNotificationResponseReceivedListener` (warm taps) and
//      `getLastNotificationResponseAsync` (the tap that COLD-STARTED the app from a killed state,
//      api/04-push §6). Injected so `Root` can be driven from a fake in the composed test, exactly as
//      `createSync`/`appState` are.
//   2. `resolvePushShellRoute` — the pure resolver: an untrusted payload → a REACHABLE shell route, or
//      `null` (navigate nowhere). It composes `resolvePushRoute` (which validates the wire shape and
//      the entity id) with the v0 shell's route map.
//
// WHERE A TAP LANDS. `resolvePushRoute` returns the wire's screens (api/04-push §4); this maps each
// to a member of `ShellRoute` (navigation/zone.ts), so a tap never points at a route that does not
// exist. A conflict opens Sync Status, whose `SyncProblem` list carries `rejected`/`quarantined`; a
// device alert (a device blocked, or a new browser waiting for an owner's approval) opens Perangkat.
// The `conflictId`/`deviceId` are dropped: both screens load their own lists.
import type { ShellRoute } from '@bolusi/device/navigation/zone';
import { resolvePushRoute } from '@bolusi/device/push/routes';

/** A tapped notification's payload — `response.notification.request.content.data` (api/04-push §4). */
export interface PushResponse {
  readonly data: unknown;
}

/**
 * The native notification-response seam (api/04-push §6). Bound over `expo-notifications` at index.ts
 * (the one site that may import native modules); a test injects a fake.
 */
export interface PushRouterPort {
  /** Warm taps: a user tapped a notification while the app was running. Returns an unsubscribe. */
  subscribeToResponses(handler: (response: PushResponse) => void): () => void;
  /**
   * The tap that launched the app from a KILLED state (api/04-push §6 killed-app delivery), or `null`.
   * Resolved once at boot — the warm listener never fires for it, so without this a cold-start deep
   * link is lost.
   */
  getInitialResponse(): Promise<PushResponse | null>;
}

/** What the composition root hands the shell to drive one navigation. A fresh object PER TAP, so a
 *  repeat tap to the same route re-navigates (object identity is the shell effect's trigger). */
export interface PushRouteRequest {
  readonly route: ShellRoute;
  /** The evening summary's store day, which Tanya AI opens on (route `assistant`). */
  readonly summaryDay?: string;
  /** Where a reminder was told, which Tanya AI opens (route `assistant`). */
  readonly toldConversationId?: string;
  /** A request waiting for a decision, which Perlu dicek opens on (route `home`). */
  readonly approvalRequestId?: string;
  /** That request's store: Perlu dicek opens it first when another one is shown (a store visit). */
  readonly approvalStoreId?: string;
  /** The person's own request that was answered: the record it was about opens (route `home`). */
  readonly answeredRequestId?: string;
  /** A servisan whose awaited part came in, which Servisan opens (route `home`). */
  readonly ticketId?: string;
  /** A link order or an agreed quote, which Pesanan in Jual opens (route `home`). */
  readonly quoteId?: string;
  /** A customer's ask for a booking, which Janji servis opens (route `home`). */
  readonly bookingId?: string;
  /** Parts of this store will run out before an order arrives: Barang opens Perlu dipesan (`home`). */
  readonly reorderStoreId?: string;
  /** The money is expected to run short: Beranda opens Perkiraan uang (`home`). */
  readonly ahead?: true;
  /** A conversation with a new message, which Chat opens (route `home`). */
  readonly chatConversationId?: string;
}

/**
 * The navigation one tapped notification asks for, or `null`. The evening summary opens Tanya AI on
 * its store day, an approval request opens Perlu dicek on it, a part that came in opens its
 * servisan, a device alert opens Perangkat; a conflict lands on Sync Status.
 */
export function resolvePushRequest(data: unknown): PushRouteRequest | null {
  const nav = resolvePushRoute(data);
  if (nav === null) return null;
  switch (nav.screen) {
    case 'summary':
      return { route: 'assistant', summaryDay: nav.params.day };
    case 'assistant':
      return { route: 'assistant', toldConversationId: nav.params.conversationId };
    case 'approvals': {
      const { requestId, storeId } = nav.params;
      return {
        route: 'home',
        approvalRequestId: requestId,
        ...(storeId === undefined ? {} : { approvalStoreId: storeId }),
      };
    }
    case 'answers':
      return { route: 'home', answeredRequestId: nav.params.requestId };
    case 'servisan':
      return { route: 'home', ticketId: nav.params.ticketId };
    case 'bookings':
      return { route: 'home', bookingId: nav.params.bookingId };
    case 'quotes':
      return { route: 'home', quoteId: nav.params.quoteId };
    case 'reorder':
      return { route: 'home', reorderStoreId: nav.params.storeId };
    case 'ahead':
      return { route: 'home', ahead: true };
    // Its limit is changed on "WhatsApp otomatis"; the shell shows home to someone who may not.
    case 'messages':
      return { route: 'automaticMessages' };
    case 'chat':
      return { route: 'home', chatConversationId: nav.params.conversationId };
    // A device alert (one blocked, or a new browser waiting for approval) opens Perangkat, where
    // the owner acts on it; the shell shows Sync Status instead to someone who cannot open it.
    case 'devices':
      return { route: 'devices' };
    // A conflict surfaces on the Sync Status screen (SyncProblem: rejected/quarantined).
    case 'conflicts':
      return { route: 'syncStatus' };
  }
}
