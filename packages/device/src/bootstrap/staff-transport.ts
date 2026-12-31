// The fetch adapter for the owner's staff changes (api/02-auth §5.4; owner decision 2026-10-27):
// `POST /v1/users`, `PATCH /v1/users/:id`, `POST /v1/users/:id/deactivate|reactivate`, a store's
// limits for a limited role (`PUT /v1/role-limits`), the role editor (`/v1/roles`), the business's
// stores (`/v1/tenant/stores`) and this device's
// name (`PATCH /v1/devices/me`), each made as the signed-in owner (`X-Acting-User`) on this device's
// bearer, the same shape as `pin-verifier-transport.ts`. The server is the authority; this only
// translates its answer into the closed `StaffAdminFailure` set the screens explain.
//
// No queue: staff changes are online only, so a network fault is `offline` right away and the owner
// tries again, rather than a change that lands hours later on a device they no longer watch.
import {
  CloseStoreRes,
  PERSON_SESSION_HEADER,
  StoreClosingRes,
  ForgottenPinAnswer,
  zAuditPage,
  zHeldWorkDecided,
  zHeldWorkResponse,
  zMissedRepairPhoto,
  zMissedRepairs,
  zReportLink,
  zUnsyncedDevicesResponse,
  zWorkplacesResponse,
} from '@bolusi/schemas';
import {
  ApprovalPinError,
  DEVICE_REVOKED_ERROR_CODE,
  passwordChangeFailure,
  PasswordChangeError,
  StaffAdminError,
  SyncTransportError,
  WebLoginError,
  type StaffAdminFailure,
  type StaffAdminPort,
} from '@bolusi/core';

import { decisionRefusal } from './decision-refusal.js';
import { SYNC_REQUEST_TIMEOUT_MS, toTransportError, withDeadline } from './transport.js';

export interface StaffTransportConfig {
  /** Base URL of the server, no trailing slash. */
  readonly baseUrl: string;
  /** The `bdt_` device token, read at call time, never cached. */
  readonly deviceToken: () => Promise<string | null>;
  /**
   * The signed-in person's session, which the server opened after checking their PIN (device
   * person-access.ts `sessionFor`): a shared device must send it to act as them. Null when there is
   * none; the server then takes nobody it cannot prove (it still takes a personal phone's person).
   */
  readonly personSession?: (actingUserId: string) => Promise<string | null>;
  /** A fresh random id, naming one request to add something (@bolusi/schemas `zRequestKey`). */
  readonly newId: () => string;
  /** Injected for tests; defaults to the global. */
  readonly fetchImpl?: typeof fetch;
  /** How long one call may take before it counts as offline; injected for tests. */
  readonly timeoutMs?: number;
}

export function createFetchStaffAdmin(config: StaffTransportConfig): StaffAdminPort {
  const doFetch = config.fetchImpl ?? fetch;
  // The person last asked for, until the server answers that they were added: asked for again
  // unchanged, it is the same request, so a lost answer never adds them twice.
  let adding: { readonly person: string; readonly key: string } | null = null;
  /** The store last asked for, kept the same way. */
  let addingStore: { readonly store: string; readonly key: string } | null = null;
  /** And the role. */
  let addingRole: { readonly role: string; readonly key: string } | null = null;
  /** And the password change, until the server answers it either way. */
  let changing: { readonly change: string; readonly key: string } | null = null;

  const call = async (
    actingUserId: string,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    refused: (response: Response) => Promise<Error> = async (response) =>
      new StaffAdminError(await failureOf(response)),
  ): Promise<unknown> => {
    const token = await config.deviceToken();
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    if (token === null) throw new StaffAdminError('unexpected');
    const send = async (signal: AbortSignal): Promise<unknown> => {
      let response: Response;
      try {
        response = await doFetch(`${config.baseUrl}${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Acting-User': actingUserId,
            ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal,
        });
      } catch {
        // fetch rejects only when no answer came back: no connection, DNS, a dropped socket.
        throw new StaffAdminError('offline');
      }
      if (!response.ok) throw (await decisionRefusal(response)) ?? (await refused(response));
      return response.json().catch(() => null);
    };
    try {
      return await withDeadline(config.timeoutMs ?? SYNC_REQUEST_TIMEOUT_MS, send);
    } catch (error) {
      // The line took the request and never answered.
      if (error instanceof SyncTransportError) throw new StaffAdminError('offline');
      throw error;
    }
  };

  return {
    async listDevices({ actingUserId }) {
      const json = (await call(actingUserId, 'GET', '/v1/devices')) as {
        readonly devices?: unknown;
      } | null;
      if (!Array.isArray(json?.devices)) throw new StaffAdminError('unexpected');
      return (json.devices as readonly ListedDevice[])
        .filter((device) => device.kind !== 'system')
        .map((device) => ({
          id: device.deviceId,
          name: device.deviceName,
          storeId: device.storeId,
          blocked: device.status === 'revoked',
          blockedAt: device.revokedAt,
          personalUserId: device.personalUserId ?? null,
          storeName: device.storeName ?? null,
          personalUserName: device.personalUserName ?? null,
          mayMove: device.mayMove === true,
          lastSyncAt: device.lastSyncAt,
          lastSeenAt: device.lastSeenAt,
        }));
    },

    async webLogin({ actingUserId, userId }) {
      const json = (await call(actingUserId, 'GET', `/v1/users/${userId}/web-login`)) as {
        readonly loginIdentifier?: unknown;
      } | null;
      const login = json?.loginIdentifier;
      if (login !== null && typeof login !== 'string') throw new StaffAdminError('unexpected');
      return { loginIdentifier: login };
    },
    async setWebLogin({ actingUserId, userId, loginIdentifier, password }) {
      await call(
        actingUserId,
        'PUT',
        `/v1/users/${userId}/web-login`,
        { loginIdentifier, password },
        webLoginRefusal,
      );
    },
    async clearWebLogin({ actingUserId, userId }) {
      await call(actingUserId, 'POST', `/v1/users/${userId}/web-login/clear`);
    },
    async listDeviceRequests({ actingUserId }) {
      const json = (await call(actingUserId, 'GET', '/v1/devices/requests')) as {
        readonly requests?: unknown;
      } | null;
      if (!Array.isArray(json?.requests)) throw new StaffAdminError('unexpected');
      return (json.requests as readonly ListedRequest[]).map((request) => ({
        id: request.id,
        storeId: request.storeId,
        userId: request.userId,
        userName: request.userName,
        deviceName: request.deviceName,
        requestedAt: request.requestedAt,
      }));
    },
    async decideDeviceRequest({ actingUserId, requestId, approve }) {
      await call(
        actingUserId,
        'POST',
        `/v1/devices/requests/${requestId}/${approve ? 'approve' : 'refuse'}`,
      );
    },
    async blockDevice({ actingUserId, deviceId }) {
      await call(actingUserId, 'POST', `/v1/devices/${deviceId}/revoke`);
    },

    async leaveStore({ actingUserId }) {
      const ended = new Error('the registration had already ended');
      await call(actingUserId, 'POST', '/v1/devices/me/leave', undefined, async (response) => {
        const { code } = await toTransportError(response.clone());
        // Asked again after a lost answer: it left the first time.
        return code === DEVICE_REVOKED_ERROR_CODE
          ? ended
          : new StaffAdminError(await failureOf(response));
      }).catch((error: unknown) => {
        if (error !== ended) throw error;
      });
    },

    async create({ actingUserId, storeId, name, roleIds }) {
      const person = JSON.stringify([actingUserId, storeId, name, roleIds]);
      if (adding?.person !== person) adding = { person, key: config.newId() };
      const json = (await call(actingUserId, 'POST', '/v1/users', {
        name,
        // Staff sign in with a PIN on store devices only (decision 4): no login, no password.
        loginIdentifier: null,
        password: null,
        storeIds: [storeId],
        roleIds,
        // The PIN is made afterwards, by the person, through "PIN karyawan" (decision 3).
        pinVerifier: null,
        key: adding.key,
      })) as { readonly userId?: unknown } | null;
      if (typeof json?.userId !== 'string') throw new StaffAdminError('unexpected');
      adding = null;
      return { userId: json.userId };
    },

    async update({ actingUserId, userId, name, roleIds, storeIds }) {
      await call(actingUserId, 'PATCH', `/v1/users/${userId}`, {
        ...(name === undefined ? {} : { name }),
        ...(roleIds === undefined ? {} : { roleIds }),
        ...(storeIds === undefined ? {} : { storeIds }),
      });
    },

    async workplaces({ actingUserId }) {
      const json = zWorkplacesResponse.safeParse(
        await call(actingUserId, 'GET', '/v1/users/workplaces'),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return {
        stores: json.data.stores,
        people: json.data.people.map(({ userId, name, roleIds, storeIds }) => ({
          id: userId,
          name,
          roleIds,
          storeIds,
        })),
      };
    },

    async setActive({ actingUserId, userId, active }) {
      await call(
        actingUserId,
        'POST',
        `/v1/users/${userId}/${active ? 'reactivate' : 'deactivate'}`,
      );
    },

    async setLimits({ actingUserId, storeId, roleId, limits }) {
      await call(actingUserId, 'PUT', '/v1/role-limits', { storeId, roleId, ...limits });
    },

    async renameDevice({ actingUserId, name }) {
      await call(actingUserId, 'PATCH', '/v1/devices/me', { deviceName: name });
    },

    async createRole({ actingUserId, name, copyFromRoleId }) {
      const role = JSON.stringify([actingUserId, name, copyFromRoleId]);
      if (addingRole?.role !== role) addingRole = { role, key: config.newId() };
      const json = (await call(actingUserId, 'POST', '/v1/roles', {
        name,
        copyFromRoleId,
        key: addingRole.key,
      })) as { readonly roleId?: unknown } | null;
      if (typeof json?.roleId !== 'string') throw new StaffAdminError('unexpected');
      addingRole = null;
      return { roleId: json.roleId };
    },

    async updateRole({ actingUserId, roleId, name, switchOn, switchOff, limited }) {
      await call(actingUserId, 'PATCH', `/v1/roles/${roleId}`, {
        ...(name === undefined ? {} : { name }),
        ...(switchOn === undefined ? {} : { switchOn }),
        ...(switchOff === undefined ? {} : { switchOff }),
        ...(limited === undefined ? {} : { limited }),
      });
    },

    async addStore({ actingUserId, name, kind }) {
      const store = JSON.stringify([actingUserId, name, kind]);
      if (addingStore?.store !== store) addingStore = { store, key: config.newId() };
      const json = (await call(actingUserId, 'POST', '/v1/tenant/stores', {
        name,
        kind,
        key: addingStore.key,
      })) as {
        readonly store?: { readonly id?: unknown };
      } | null;
      if (typeof json?.store?.id !== 'string') throw new StaffAdminError('unexpected');
      addingStore = null;
      return { storeId: json.store.id };
    },

    async renameStore({ actingUserId, storeId, name }) {
      await call(actingUserId, 'PATCH', `/v1/tenant/stores/${storeId}`, { name });
    },

    async storeClosing({ actingUserId, storeId }) {
      const json = StoreClosingRes.safeParse(
        await call(actingUserId, 'GET', `/v1/tenant/stores/${storeId}/closing`),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data;
    },

    async closeStore({ actingUserId, storeId, remove }) {
      const json = CloseStoreRes.safeParse(
        await call(actingUserId, 'POST', `/v1/tenant/stores/${storeId}/close`, { remove }),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data;
    },

    async reopenStore({ actingUserId, storeId }) {
      await call(actingUserId, 'POST', `/v1/tenant/stores/${storeId}/reopen`, {});
    },

    async missedRepairs({ actingUserId }) {
      const json = zMissedRepairs.safeParse(await call(actingUserId, 'GET', '/v1/missed-repairs'));
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data;
    },

    async missedRepairPhoto({ actingUserId, itemId }) {
      const json = zMissedRepairPhoto.safeParse(
        await call(actingUserId, 'GET', `/v1/missed-repairs/${itemId}/photo`),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data.jpeg;
    },

    async decideMissedRepair({ actingUserId, itemId, verdict }) {
      await call(actingUserId, 'POST', `/v1/missed-repairs/${itemId}/decision`, { verdict });
    },

    async reportLink({ actingUserId, storeId, replace }) {
      const json = zReportLink.safeParse(
        await call(actingUserId, 'POST', `/v1/missed-repairs/stores/${storeId}/link`, { replace }),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data.code;
    },

    async setIdleLock({ actingUserId, seconds }) {
      await call(actingUserId, 'PATCH', '/v1/tenant/settings', { idleLockSeconds: seconds });
    },

    async deleteRole({ actingUserId, roleId }) {
      await call(actingUserId, 'DELETE', `/v1/roles/${roleId}`);
    },

    async setApprovalPin({ actingUserId, pin, proof }) {
      await call(
        actingUserId,
        'PUT',
        `/v1/users/${actingUserId}/approval-pin`,
        { pin, ...(proof === undefined ? {} : { proof }) },
        approvalRefusal,
      );
    },

    async approvalPinSet({ actingUserId }) {
      const json = (await call(actingUserId, 'GET', `/v1/users/${actingUserId}/approval-pin`)) as {
        set?: unknown;
        ownPhone?: unknown;
      };
      return { set: json.set === true, ownPhone: json.ownPhone === true };
    },

    async beforeLeaving({ actingUserId, userId }) {
      const json = zUnsyncedDevicesResponse.safeParse(
        await call(actingUserId, 'GET', `/v1/users/${userId}/unsynced-devices`),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return {
        devices: json.data.devices.map(({ deviceId, ...device }) => ({ id: deviceId, ...device })),
        holds: json.data.holds,
      };
    },

    async heldWork({ actingUserId }) {
      const json = zHeldWorkResponse.safeParse(await call(actingUserId, 'GET', '/v1/held-work'));
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data.groups;
    },

    async auditLog({ actingUserId, query }) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined) continue;
        params.set(key, Array.isArray(value) ? value.join(',') : String(value));
      }
      const search = params.toString();
      const json = zAuditPage.safeParse(
        await call(actingUserId, 'GET', `/v1/audit${search === '' ? '' : `?${search}`}`),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data;
    },

    async decideHeldWork({ actingUserId, deviceId, userId, storeId, decision }) {
      const json = zHeldWorkDecided.safeParse(
        await call(actingUserId, 'POST', '/v1/held-work/decide', {
          deviceId,
          userId,
          storeId,
          decision,
        }),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data;
    },

    async changePassword({ actingUserId, currentPassword, newPassword }) {
      const change = JSON.stringify([actingUserId, currentPassword, newPassword]);
      if (changing?.change !== change) changing = { change, key: config.newId() };
      try {
        await call(
          actingUserId,
          'POST',
          '/v1/auth/password',
          { currentPassword, newPassword, key: changing.key },
          passwordRefusal,
        );
        changing = null;
      } catch (error) {
        if (passwordChangeFailure(error) !== 'offline') changing = null;
        throw error;
      }
    },

    async forgottenPin({ userId, password, verifier }) {
      const json = ForgottenPinAnswer.safeParse(
        await call(
          userId,
          'POST',
          `/v1/users/${userId}/forgotten-pin`,
          { password, verifier },
          approvalRefusal,
        ),
      );
      if (!json.success) throw new StaffAdminError('unexpected');
      return json.data.asOf;
    },

    async clearApprovalPin({ actingUserId, targetUserId, pin }) {
      await call(
        actingUserId,
        'POST',
        `/v1/users/${targetUserId}/approval-pin/clear`,
        { pin },
        approvalRefusal,
      );
    },
  };
}

/** A row of `GET /v1/devices/requests`, the fields the device list reads. */
interface ListedRequest {
  readonly id: string;
  readonly storeId: string;
  readonly userId: string;
  readonly userName: string;
  readonly deviceName: string;
  readonly requestedAt: number;
}

/** A row of `GET /v1/devices` (api/02-auth §7.1), the fields the device list reads. */
interface ListedDevice {
  readonly deviceId: string;
  readonly deviceName: string | null;
  readonly storeId: string | null;
  readonly status: string;
  readonly kind?: string;
  readonly personalUserId?: string | null;
  readonly storeName?: string | null;
  readonly personalUserName?: string | null;
  readonly mayMove?: boolean;
  readonly lastSyncAt: number | null;
  readonly lastSeenAt: number | null;
  readonly revokedAt: number | null;
}

/** An approval PIN call's refusal: a wrong proof or an unusable PIN, else as any staff change. */
async function approvalRefusal(response: Response): Promise<Error> {
  const code = await codeOf(response.clone());
  if (code === 'AUTH_INVALID_CREDENTIALS') return new ApprovalPinError('wrongProof');
  if (code === 'APPROVAL_PIN_WEAK') return new ApprovalPinError('weakPin');
  return new ApprovalPinError(await failureOf(response));
}

async function codeOf(response: Response): Promise<unknown> {
  const json = (await response.json().catch(() => null)) as {
    readonly error?: { readonly code?: unknown };
  } | null;
  return json?.error?.code;
}

/** The api/00 §7 error envelope's code, mapped to what the owner can do about it. */
/** A web sign-in's refusal: an account name someone already has, else as any staff change. */
async function webLoginRefusal(response: Response): Promise<Error> {
  const code = await codeOf(response.clone());
  if (code === 'LOGIN_IDENTIFIER_TAKEN') return new WebLoginError('loginTaken');
  return new WebLoginError(await failureOf(response));
}

/** A password change's refusal: a wrong current password, else as any staff change. */
async function passwordRefusal(response: Response): Promise<Error> {
  const code = await codeOf(response.clone());
  if (code === 'AUTH_INVALID_CREDENTIALS') return new PasswordChangeError('wrongPassword');
  return new PasswordChangeError(await failureOf(response));
}

async function failureOf(response: Response): Promise<StaffAdminFailure> {
  const json = (await response.json().catch(() => null)) as {
    readonly error?: { readonly code?: unknown };
  } | null;
  const code = json?.error?.code;
  if (code === 'LAST_ADMIN_PROTECTED') return 'lastOwner';
  if (response.status === 403 || response.status === 404) return 'denied';
  if (response.status === 429) return 'rateLimited';
  // A gateway with no route to the server is the same as no connection to the owner.
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return 'offline';
  }
  return 'unexpected';
}
