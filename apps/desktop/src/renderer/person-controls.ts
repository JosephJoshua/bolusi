// What a person's screens may ask of the core, each named for the person signed in (the core refuses
// it for anyone else): the staff chat, Tanya AI, Beranda, the other stores, Settings and the approval
// PIN. The PC's window and the phone's window in a browser both draw from these.
import {
  useStaffChatActive,
  type StaffChatFiles,
  type StaffChatKeptVoice,
  type StaffChatVoices,
  type VoiceClip,
  type PersonPhotoControls,
  type StoreVisits,
  type VisitOutcome,
} from '@bolusi/modules/screen-kit';
import {
  derivePinAuthState,
  needsApprovalPin,
  retryAfterDecision,
  type DecisionAbout,
  type BusinessStores,
  type StaffDirectory,
} from '@bolusi/core';
import type { DecisionOpening } from '@bolusi/device/bootstrap/person-access';
import { proofKindsFor, type ProofKind } from '@bolusi/device/models/approval-pin/model';
import type { CloseStoreRes, MissedRepairs, StoreClosingRes } from '@bolusi/schemas';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import type { AiLimitsView } from '@bolusi/device/models/ai-limits/model';
import type {
  AssistantControls,
  OverviewControls,
  ChartsOutcome,
  ConversationsOutcome,
  MemoriesOutcome,
  RemindersOutcome,
  OpeningOutcome,
  OpenConversationOutcome,
  LatestSummaryOutcome,
  AheadOutcome,
  OverviewOutcome,
  RecordsOutcome,
  ReportOutcome,
  RemoveChartOutcome,
  SaveChartOutcome,
} from '@bolusi/device/bootstrap/assistant';
import { askSent } from '@bolusi/device/bootstrap/ai-transport';
import type {
  ChartsFailure,
  ReminderRefusal,
  MonthOutcome,
  TranscribeOutcome,
} from '@bolusi/device/bootstrap/ai-transport';
import type { AssistantOutcome } from '@bolusi/device/models/assistant/model';
import type { DeviceList, StillHere } from '@bolusi/device/models/devices/model';
import type { PinTargetUser } from '@bolusi/device/models/pin/pin-target';
import { useEffect, useMemo, useRef } from 'react';
import {
  CORE_EVENTS,
  type AskProgress,
  type CoreState,
  type SessionView,
  type CoreMethod,
} from '../core/api.js';
import type { CoreClient } from './core-client.js';
import { type ApprovalPinPort, type ConfirmingOwner } from './approval-pin.js';
import type { SettingsAccess } from './settings/access.js';
import { createWindowChat } from './chat/controller.js';
import { useWindowInFront } from './chat/presence.js';
import { createWindowPersonPhotos } from './person-photos.js';
import { createWindowChatFiles } from './chat/files.js';
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { WINDOW_VOICE_PLAYBACK } from './window-voice.js';

/** The store switch (a store visit): the core opens and closes it as this person. */
export function useStoreVisits(
  client: CoreClient,
  session: SessionView,
  userId: string,
): StoreVisits | undefined {
  const storesJson = JSON.stringify(session.stores);
  return useMemo((): StoreVisits | undefined => {
    const view = JSON.parse(storesJson) as SessionView['stores'];
    if (view === null) return undefined;
    return {
      home: view.home,
      visiting: view.visiting,
      others: () => Promise.resolve(view.others),
      visit: (store) => client.call<VisitOutcome>('stores.visit', userId, store.id),
      leave: () => client.call<void>('stores.leave', userId),
    };
  }, [storesJson, client, userId]);
}

/** Chats, colleagues' photos, voice notes and files, while `held`: undefined chat and photos else. */
export function useWindowStaffChat(
  client: CoreClient,
  userId: string,
  sync: CoreState['sync'],
  held: boolean,
  /** On a phone, which hands a sent file to its other apps. */
  onPhone = false,
): {
  readonly chat: ChatController | undefined;
  readonly personPhotos: PersonPhotoControls | undefined;
  readonly chatVoices: Pick<StaffChatVoices, 'keep' | 'usePlayback'>;
  readonly chatFiles: StaffChatFiles;
} {
  // The person's staff chat: held by this window while they are signed in, fetched through the
  // core, and asked again after every sync cycle (the server's poke starts one).
  const chat = useMemo(
    () => (held ? createWindowChat(client, userId) : undefined),
    [client, userId, held],
  );
  // Colleagues' profile photos, following the people of the chats.
  const personPhotos = useMemo(
    () => (chat === undefined ? undefined : createWindowPersonPhotos(client, userId, chat)),
    [client, userId, chat],
  );
  // Voice notes: the core keeps a recording as this person; the window's one player plays them.
  const chatVoices = useMemo(
    () => ({
      keep: (clip: VoiceClip) =>
        client.call<StaffChatKeptVoice | null>('chat.keepVoice', userId, clip),
      usePlayback: WINDOW_VOICE_PLAYBACK,
    }),
    [client, userId],
  );
  const chatFiles = useMemo(
    () => createWindowChatFiles(client, userId, onPhone),
    [client, userId, onPhone],
  );
  useEffect(() => {
    void chat?.start();
  }, [chat]);
  const lastSyncAt = sync?.state.lastSuccessfulSyncAt ?? null;
  useEffect(() => {
    if (lastSyncAt !== null) void chat?.sync();
  }, [chat, lastSyncAt]);
  // This part of the window is taken down while it is locked, so nobody is said to be here then.
  useStaffChatActive(chat ?? null, useWindowInFront() && sync?.isOffline !== true);
  return { chat, personPhotos, chatVoices, chatFiles };
}

/** "Tanya AI": the core asks the server as this person; a call that fails is an answer it explains. */
export function useAssistantControls(
  client: CoreClient,
  userId: string,
  canAskAi: boolean,
): AssistantControls | undefined {
  return useMemo(
    (): AssistantControls | undefined =>
      canAskAi
        ? {
            newAskId: () => crypto.randomUUID(),
            ask: async (question, conversationId, follow) => {
              // The core answers as the words come; this window hears its own question's only.
              const askId = follow?.askId ?? crypto.randomUUID();
              const stopListening = client.on(CORE_EVENTS.askProgress, (event) => {
                const progress = event as AskProgress;
                if (progress.askId !== askId) return;
                if ('step' in progress) follow?.onStep?.(progress.step);
                else follow?.onText?.(progress.text);
              });
              const stop = () =>
                void client.call('assistant.stopAsk', askId).catch(() => undefined);
              follow?.signal?.addEventListener('abort', stop);
              try {
                return await client.call<AssistantOutcome>(
                  'assistant.ask',
                  userId,
                  question,
                  conversationId,
                  askId,
                  askSent(follow),
                );
              } catch {
                return { kind: 'unavailable' };
              } finally {
                stopListening();
                follow?.signal?.removeEventListener('abort', stop);
              }
            },
            conversations: (search, after) =>
              client
                .call<ConversationsOutcome>('assistant.conversations', userId, search, after)
                .catch((): ConversationsOutcome => ({ kind: 'unavailable' })),
            questionPhoto: (conversationId, photoId) =>
              client
                .call<string | null>('assistant.questionPhoto', userId, conversationId, photoId)
                .catch(() => null),
            openConversation: (id) =>
              client
                .call<OpenConversationOutcome>('assistant.openConversation', userId, id)
                .catch((): OpenConversationOutcome => ({ kind: 'unavailable' })),
            openSummary: (day) =>
              client
                .call<OpenConversationOutcome>('assistant.openSummary', userId, day)
                .catch((): OpenConversationOutcome => ({ kind: 'unavailable' })),
            removeConversation: (id) =>
              client
                .call<'removed' | ChartsFailure>('assistant.removeConversation', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            memories: () =>
              client
                .call<MemoriesOutcome>('assistant.memories', userId)
                .catch((): MemoriesOutcome => ({ kind: 'unavailable' })),
            forgetMemory: (id) =>
              client
                .call<'removed' | ChartsFailure>('assistant.forgetMemory', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            shareMemory: (id) =>
              client
                .call<'shared' | ChartsFailure>('assistant.shareMemory', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            sawMemories: (ids) =>
              client.call<void>('assistant.sawMemories', userId, ids).catch(() => undefined),
            setLearning: (learns) =>
              client
                .call<'saved' | ChartsFailure>('assistant.setLearning', userId, learns)
                .catch((): ChartsFailure => 'unavailable'),
            reminders: () =>
              client
                .call<RemindersOutcome>('assistant.reminders', userId)
                .catch((): RemindersOutcome => ({ kind: 'unavailable' })),
            startReminder: (turnId) =>
              client
                .call<'started' | ReminderRefusal | ChartsFailure>(
                  'assistant.startReminder',
                  userId,
                  turnId,
                )
                .catch((): ChartsFailure => 'unavailable'),
            switchReminder: (id, active) =>
              client
                .call<'switched' | ReminderRefusal | ChartsFailure>(
                  'assistant.switchReminder',
                  userId,
                  id,
                  active,
                )
                .catch((): ChartsFailure => 'unavailable'),
            removeReminder: (id) =>
              client
                .call<'removed' | ChartsFailure>('assistant.removeReminder', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            rateTurn: (conversationId, turnId, helpful) =>
              client
                .call<'rated' | ChartsFailure>(
                  'assistant.rateTurn',
                  userId,
                  conversationId,
                  turnId,
                  helpful,
                )
                .catch((): ChartsFailure => 'unavailable'),
            dropDraft: (conversationId, turnId) =>
              client
                .call<'dropped' | ChartsFailure>(
                  'assistant.dropDraft',
                  userId,
                  conversationId,
                  turnId,
                )
                .catch((): ChartsFailure => 'unavailable'),
            judgeFinding: (findingId, verdict) =>
              client
                .call<'judged' | ChartsFailure>(
                  'assistant.judgeFinding',
                  userId,
                  findingId,
                  verdict,
                )
                .catch((): ChartsFailure => 'unavailable'),
            transcribe: (recording) =>
              client
                .call<TranscribeOutcome>('assistant.transcribe', userId, recording)
                .catch((): TranscribeOutcome => ({ kind: 'unavailable' })),
            charts: () =>
              client
                .call<ChartsOutcome>('assistant.charts', userId)
                .catch((): ChartsOutcome => ({ kind: 'unavailable' })),
            saveChart: (spec) =>
              client
                .call<SaveChartOutcome>('assistant.saveChart', userId, spec)
                .catch((): SaveChartOutcome => 'unavailable'),
            removeChart: (id) =>
              client
                .call<RemoveChartOutcome>('assistant.removeChart', userId, id)
                .catch((): RemoveChartOutcome => 'unavailable'),
            opening: () =>
              client
                .call<OpeningOutcome>('assistant.opening', userId)
                .catch((): OpeningOutcome => ({ kind: 'unavailable' })),
            latestSummary: () =>
              client
                .call<LatestSummaryOutcome>('assistant.latestSummary', userId)
                .catch((): LatestSummaryOutcome => ({ kind: 'unavailable' })),
          }
        : undefined,
    [canAskAi, client, userId],
  );
}

/** Beranda's cards, for owners and Manajer with Tanya AI on or off: counted on the server as them. */
export function useOverviewControls(
  client: CoreClient,
  userId: string,
  canSeeOverview: boolean,
  /** Asks for the approval PIN; read at the ask, so the cards are not counted again. */
  askDecision: { readonly current: (about: DecisionAbout | null) => Promise<boolean> },
): OverviewControls | undefined {
  return useMemo(
    (): OverviewControls | undefined =>
      canSeeOverview
        ? {
            overview: (period, storeId) =>
              client
                .call<OverviewOutcome>('assistant.overview', userId, period, storeId)
                .catch((): OverviewOutcome => ({ kind: 'unavailable' })),
            overviewRecords: (period, storeId, figure) =>
              client
                .call<RecordsOutcome>('assistant.overviewRecords', userId, period, storeId, figure)
                .catch((): RecordsOutcome => ({ kind: 'unavailable' })),
            report: (report, range, storeId, open) =>
              client
                .call<ReportOutcome>('assistant.report', userId, report, range, storeId, open)
                .catch((): ReportOutcome => ({ kind: 'unavailable' })),
            // Tutup bulan asks for the approval PIN on this shared PC, then is sent once more.
            month: (req) =>
              retryAfterDecision(
                () => client.call<MonthOutcome>('assistant.month', userId, req),
                (about) => askDecision.current(about),
              ).catch((error: unknown): MonthOutcome => {
                if (needsApprovalPin(error)) throw error;
                return 'unavailable';
              }),
            // So is Pajak's settings.
            tax: (settings) =>
              retryAfterDecision(
                () => client.call<'saved' | ChartsFailure>('assistant.tax', userId, settings),
                (about) => askDecision.current(about),
              ).catch((error: unknown): ChartsFailure => {
                if (needsApprovalPin(error)) throw error;
                return 'unavailable';
              }),
            ahead: (storeId) =>
              client
                .call<AheadOutcome>('assistant.ahead', userId, storeId)
                .catch((): AheadOutcome => ({ kind: 'unavailable' })),
            aheadSettings: (settings) =>
              retryAfterDecision(
                () =>
                  client.call<'saved' | ChartsFailure>('assistant.aheadSettings', userId, settings),
                (about) => askDecision.current(about),
              ).catch((error: unknown): ChartsFailure => {
                if (needsApprovalPin(error)) throw error;
                return 'unavailable';
              }),
          }
        : undefined,
    [canSeeOverview, client, userId, askDecision],
  );
}

/**
 * The signed-in person's approval PIN on this PC, a shared device: opening a decision session with
 * it, and setting it with a proof (their password as the main owner, else an owner here confirming).
 */
export function useApprovalPin(
  client: CoreClient,
  session: SessionView,
  userId: string,
): {
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
} {
  const { tenantAdmin, users } = session;
  const port = useMemo(
    (): ApprovalPinPort => ({
      open: (pin) => client.call<DecisionOpening>('session.openDecision', userId, pin),
      set: (pin, proof) => client.call<void>('approvalPin.set', userId, pin, proof),
      isSet: () => client.call<boolean>('approvalPin.isSet', userId),
    }),
    [client, userId],
  );
  const owners = useMemo(
    () =>
      (users ?? [])
        .filter((other) => other.id !== userId && other.roleKeys.some(isOwnerRole))
        .map((other) => ({ userId: other.id, name: other.name })),
    [users, userId],
  );
  const proofKinds = useMemo(
    () => proofKindsFor({ personalDevice: false, tenantAdmin, mayHaveOne: true }),
    [tenantAdmin],
  );
  return { port, proofKinds, owners };
}

function isOwnerRole(roleKey: string): boolean {
  return roleKey === 'main_owner' || roleKey === 'store_owner';
}

/**
 * What Settings may do for the person signed in, each part only when the core says they may: their
 * own PIN always, colleagues' PINs with unlock or reset, "Karyawan" with staff rights. Every call
 * names the person, and the core refuses it for anyone else.
 */
export function useSettingsAccess(
  client: CoreClient,
  state: CoreState,
  session: SessionView,
  userId: string,
  approval: SettingsAccess['approvalPin'],
  /** Asks for the approval PIN when an owner's change was refused for want of it. */
  askDecision: (about: DecisionAbout | null) => Promise<boolean>,
): SettingsAccess {
  // Read at the ask, so the controls are not rebuilt each time the prompt renders.
  const askDecisionRef = useRef(askDecision);
  askDecisionRef.current = askDecision;
  const {
    canUnlock,
    canReset,
    canManageStaff,
    canSetLimits,
    canRenameDevice,
    canBlockDevices,
    tenantAdmin,
    makesDecisions,
    pinRows,
  } = session;
  // Colleagues whose PIN is locked here, from the same lockout machine as the PIN pad.
  const lockedCount = Object.entries(pinRows).filter(
    ([id, row]) => id !== userId && derivePinAuthState(row) === 'locked_out',
  ).length;
  const device = state.deviceInfo;
  return useMemo((): SettingsAccess => {
    const call = <T>(method: CoreMethod, ...args: readonly unknown[]): Promise<T> =>
      client.call<T>(method, userId, ...args);
    // An owner's change the server takes only with the approval PIN on this shared PC asks for it
    // and is sent once more (core port.ts `retryAfterDecision`).
    const decide = <T>(method: CoreMethod, ...args: readonly unknown[]): Promise<T> =>
      retryAfterDecision(
        () => call<T>(method, ...args),
        (about) => askDecisionRef.current(about),
      );
    const staff: StaffControls | undefined = canManageStaff
      ? {
          tenantAdmin,
          load: () => call<StaffDirectory>('staff.list'),
          onCreate: (draft) => decide<{ readonly userId: string }>('staff.create', draft),
          onUpdate: (memberId, change) => decide<void>('staff.update', memberId, change),
          workplaces: () =>
            call<Awaited<ReturnType<StaffControls['workplaces']>>>('staff.workplaces'),
          onSetActive: (memberId, active) => decide<void>('staff.setActive', memberId, active),
          canSetLimits,
          onSetLimits: (roleId, limits) => decide<void>('staff.setLimits', roleId, limits),
          onCreateRole: (name, copyFromRoleId) =>
            decide<{ readonly roleId: string }>('staff.createRole', name, copyFromRoleId),
          onUpdateRole: (roleId, change) => decide<void>('staff.updateRole', roleId, change),
          onDeleteRole: (roleId) => decide<void>('staff.deleteRole', roleId),
          loadStores: () => call<BusinessStores>('staff.stores'),
          onAddStore: (name, kind) =>
            decide<{ readonly storeId: string }>('staff.addStore', name, kind),
          onRenameStore: (storeId, name) => decide<void>('staff.renameStore', storeId, name),
          storeClosing: {
            read: (storeId) => decide<StoreClosingRes>('staff.storeClosing', storeId),
            close: (storeId, remove) => decide<CloseStoreRes>('staff.closeStore', storeId, remove),
            reopen: (storeId) => decide<void>('staff.reopenStore', storeId),
          },
          idleLock: {
            read: () => call<number>('staff.idleLock'),
            set: (seconds) => decide<void>('staff.setIdleLock', seconds),
          },
          missedRepairs: {
            read: () => call<MissedRepairs>('staff.missedRepairs'),
            photo: (itemId) => call<string>('staff.missedRepairPhoto', itemId),
            decide: (itemId, verdict) => decide<void>('staff.decideMissedRepair', itemId, verdict),
            link: (storeId, replace) => decide<string>('staff.reportLink', storeId, replace),
          },
          beforeLeaving: (memberId) =>
            call<Awaited<ReturnType<StaffControls['beforeLeaving']>>>(
              'staff.beforeLeaving',
              memberId,
            ),
          webLogin: {
            read: (memberId) => call<string | null>('staff.webLogin', memberId),
            set: (memberId, login, password) =>
              decide<void>('staff.setWebLogin', memberId, login, password),
            clear: (memberId) => decide<void>('staff.clearWebLogin', memberId),
          },
          auditLog: (query) =>
            call<Awaited<ReturnType<StaffControls['auditLog']>>>('audit.read', query),
          heldWork: {
            list: () =>
              call<Awaited<ReturnType<StaffControls['heldWork']['list']>>>('heldWork.list'),
            decide: (group, decision) =>
              decide<Awaited<ReturnType<StaffControls['heldWork']['decide']>>>(
                'heldWork.decide',
                { deviceId: group.deviceId, userId: group.userId, storeId: group.storeId },
                decision,
              ),
          },
        }
      : undefined;
    return {
      changePin: (currentPin, newPin) => call<void>('session.changePin', currentPin, newPin),
      changePassword: tenantAdmin
        ? (currentPassword, newPassword) =>
            call<void>('account.changePassword', currentPassword, newPassword)
        : undefined,
      staffPins:
        canUnlock || canReset
          ? {
              canUnlock,
              canReset,
              lockedCount,
              list: () => call<readonly PinTargetUser[]>('session.listPinTargets'),
              clearLockout: (targetUserId) => call<void>('session.clearLockout', targetUserId),
              resetPin: (targetUserId, newPin) =>
                call<void>('session.resetPin', targetUserId, newPin),
            }
          : undefined,
      staff,
      device,
      renameDevice: canRenameDevice ? (name) => decide<void>('device.rename', name) : undefined,
      devices: canBlockDevices
        ? {
            load: () => call<DeviceList>('devices.list'),
            block: (deviceId) => decide<void>('devices.block', deviceId),
            decide: (requestId, approve) => decide<void>('devices.decide', requestId, approve),
            move: () => decide<StillHere>('devices.move'),
          }
        : undefined,
      aiLimits: canSetLimits
        ? {
            load: () => call<AiLimitsView>('aiLimits.load'),
            set: (target, monthlyRp) => decide<void>('aiLimits.set', target, monthlyRp),
          }
        : undefined,
      chooseLocale: (locale) => call<void>('device.setLocale', locale),
      approvalPin: makesDecisions ? approval : undefined,
    };
  }, [
    approval,
    makesDecisions,
    client,
    userId,
    canUnlock,
    canReset,
    canManageStaff,
    canSetLimits,
    canRenameDevice,
    canBlockDevices,
    tenantAdmin,
    lockedCount,
    device,
  ]);
}
