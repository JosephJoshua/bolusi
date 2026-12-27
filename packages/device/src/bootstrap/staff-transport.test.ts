// The staff fetch adapter: the wire the server's user endpoints expect, made as the acting owner on
// the device bearer, and the closed failure set the screens explain. `fetch` is injected.
import {
  askingDecision,
  passwordChangeFailure,
  StaffAdminError,
  staffAdminFailure,
} from '@bolusi/core';
import { describe, expect, test, vi } from 'vitest';

import { createFetchStaffAdmin } from './staff-transport.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Ids in order: id-1, id-2, … */
function ids(): () => string {
  let next = 0;
  return () => `id-${String((next += 1))}`;
}

function admin(fetchImpl: typeof fetch, token: string | null = 'bdt_secret') {
  return createFetchStaffAdmin({
    baseUrl: 'https://api.example.com',
    deviceToken: () => Promise.resolve(token),
    newId: ids(),
    fetchImpl,
  });
}

function sent(doFetch: ReturnType<typeof vi.fn>) {
  const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
  return {
    url,
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: init.body === undefined ? undefined : (JSON.parse(init.body as string) as unknown),
  };
}

describe('the staff wire', () => {
  test('create posts a PIN-only person in this store, as the owner', async () => {
    const doFetch = vi.fn(async () => jsonResponse(201, { userId: 'u-new' }));
    const result = await admin(doFetch as unknown as typeof fetch).create({
      actingUserId: 'u-owner',
      storeId: 's-1',
      name: 'Rina',
      roleIds: ['r-cashier', 'r-tech'],
    });
    expect(result).toEqual({ userId: 'u-new' });
    expect(sent(doFetch)).toEqual({
      url: 'https://api.example.com/v1/users',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer bdt_secret',
        'X-Acting-User': 'u-owner',
      },
      body: {
        name: 'Rina',
        loginIdentifier: null,
        password: null,
        storeIds: ['s-1'],
        roleIds: ['r-cashier', 'r-tech'],
        pinVerifier: null,
        key: 'id-1',
      },
    });
  });

  test('someone added again after a lost answer is the same request; the next person is another', async () => {
    const keys: unknown[] = [];
    let lost = true;
    const doFetch = vi.fn((_url: string, init: RequestInit) => {
      keys.push((JSON.parse(init.body as string) as { key: unknown }).key);
      if (!lost) return Promise.resolve(jsonResponse(201, { userId: 'u-new' }));
      lost = false;
      return Promise.reject(new TypeError('Network request failed'));
    });
    const port = admin(doFetch as unknown as typeof fetch);
    const rina = { actingUserId: 'u-owner', storeId: 's-1', name: 'Rina', roleIds: ['r-1'] };

    await expect(port.create(rina)).rejects.toBeInstanceOf(StaffAdminError);
    await port.create(rina);
    // Added: another Rina is another person.
    await port.create(rina);

    expect(keys).toEqual(['id-1', 'id-1', 'id-2']);
  });

  test('a store added again after a lost answer is the same request; another store is another', async () => {
    const keys: unknown[] = [];
    let lost = true;
    const doFetch = vi.fn((_url: string, init: RequestInit) => {
      keys.push((JSON.parse(init.body as string) as { key: unknown }).key);
      if (!lost) return Promise.resolve(jsonResponse(201, { store: { id: 's-new' } }));
      lost = false;
      return Promise.reject(new TypeError('Network request failed'));
    });
    const port = admin(doFetch as unknown as typeof fetch);
    const abepura = { actingUserId: 'u-owner', name: 'Toko Abepura', kind: 'store' as const };

    await expect(port.addStore(abepura)).rejects.toBeInstanceOf(StaffAdminError);
    await port.addStore(abepura);
    await port.addStore({ ...abepura, name: 'Toko Waena' });

    expect(keys).toEqual(['id-1', 'id-1', 'id-2']);
  });

  test('a role made again after a lost answer is the same request; another role is another', async () => {
    const keys: unknown[] = [];
    let lost = true;
    const doFetch = vi.fn((_url: string, init: RequestInit) => {
      keys.push((JSON.parse(init.body as string) as { key: unknown }).key);
      if (!lost) return Promise.resolve(jsonResponse(201, { roleId: 'r-new' }));
      lost = false;
      return Promise.reject(new TypeError('Network request failed'));
    });
    const port = admin(doFetch as unknown as typeof fetch);
    const senior = { actingUserId: 'u-owner', name: 'Kasir senior', copyFromRoleId: 'r-1' };

    await expect(port.createRole(senior)).rejects.toBeInstanceOf(StaffAdminError);
    await port.createRole(senior);
    await port.createRole({ ...senior, name: 'Kasir malam' });

    expect(keys).toEqual(['id-1', 'id-1', 'id-2']);
  });

  test('update sends only what changed; setActive picks the endpoint', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { userId: 'u-1' }));
    const port = admin(doFetch as unknown as typeof fetch);
    await port.update({ actingUserId: 'u-owner', userId: 'u-1', roleIds: ['r-tech'] });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/users/u-1',
      method: 'PATCH',
      body: { roleIds: ['r-tech'] },
    });

    doFetch.mockClear();
    await port.setActive({ actingUserId: 'u-owner', userId: 'u-1', active: false });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/users/u-1/deactivate',
      method: 'POST',
      body: undefined,
    });
    doFetch.mockClear();
    await port.setActive({ actingUserId: 'u-owner', userId: 'u-1', active: true });
    expect(sent(doFetch).url).toBe('https://api.example.com/v1/users/u-1/reactivate');
  });

  test('moves someone by naming every store they work at, and reads where people work', async () => {
    const id = '0196a000-0000-7000-8000-000000000002';
    const store = { id, name: 'Toko B', kind: 'store' };
    const doFetch = vi.fn(async () =>
      jsonResponse(200, {
        stores: [store],
        people: [{ userId: id, name: 'Rina', roleIds: [id], storeIds: [id] }],
      }),
    );
    const port = admin(doFetch as unknown as typeof fetch);
    await port.update({ actingUserId: 'u-owner', userId: 'u-1', storeIds: ['s-2'] });
    expect(sent(doFetch).body).toEqual({ storeIds: ['s-2'] });
    doFetch.mockClear();
    await expect(port.workplaces({ actingUserId: 'u-owner' })).resolves.toEqual({
      stores: [store],
      people: [{ id, name: 'Rina', roleIds: [id], storeIds: [id] }],
    });
    expect(sent(doFetch).url).toBe('https://api.example.com/v1/users/workplaces');
  });

  test('asks which store devices may hold someone’s unsent work, and maps them', async () => {
    const pc = '0196a000-0000-7000-8000-000000000001';
    const doFetch = vi.fn(async () =>
      jsonResponse(200, {
        devices: [{ deviceId: pc, storeId: pc, name: 'Kasir depan', lastContactAt: 5 }],
        holds: [{ storeId: pc, storeName: 'Toko A', servisan: 2, kasbon: 0 }],
      }),
    );
    const port = admin(doFetch as unknown as typeof fetch);
    await expect(port.beforeLeaving({ actingUserId: 'u-owner', userId: 'u-1' })).resolves.toEqual({
      devices: [{ id: pc, storeId: pc, name: 'Kasir depan', lastContactAt: 5 }],
      // An older server names no cash for the owner.
      holds: [{ storeId: pc, storeName: 'Toko A', servisan: 2, kasbon: 0, handedCash: 0 }],
    });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/users/u-1/unsynced-devices',
      method: 'GET',
    });
  });

  test('lists held work and sends the owner’s answer for one person and device', async () => {
    const ids = {
      device: '0196a000-0000-7000-8000-000000000001',
      user: '0196a000-0000-7000-8000-000000000002',
      store: '0196a000-0000-7000-8000-000000000003',
      op: '0196a000-0000-7000-8000-000000000004',
    };
    const group = {
      deviceId: ids.device,
      deviceName: 'Kasir depan',
      userId: ids.user,
      userName: 'Sinta',
      storeId: ids.store,
      leftAt: 10,
      changes: [
        {
          id: ids.op,
          type: 'repair.ticket_created',
          entityType: 'ticket',
          entityId: ids.op,
          at: 5,
        },
      ],
    };
    const doFetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { groups: [group] }))
      .mockResolvedValueOnce(jsonResponse(200, { accepted: 1, declined: 0, refused: [] }));
    const port = admin(doFetch as unknown as typeof fetch);
    await expect(port.heldWork({ actingUserId: 'u-owner' })).resolves.toEqual([group]);
    await expect(
      port.decideHeldWork({
        actingUserId: 'u-owner',
        deviceId: ids.device,
        userId: ids.user,
        storeId: ids.store,
        decision: 'accept',
      }),
    ).resolves.toEqual({ accepted: 1, declined: 0, refused: [] });
    const [url, init] = doFetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/held-work/decide');
    expect(JSON.parse(init.body as string)).toEqual({
      deviceId: ids.device,
      userId: ids.user,
      storeId: ids.store,
      decision: 'accept',
    });
  });

  test('an unreadable held-work answer is unexpected, never an empty list', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { nope: true }));
    const port = admin(doFetch as unknown as typeof fetch);
    await expect(port.heldWork({ actingUserId: 'u-owner' })).rejects.toBeInstanceOf(
      StaffAdminError,
    );
  });

  test('setLimits puts a role’s three amounts at this store', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { roleId: 'r-m', storeId: 's-1' }));
    await admin(doFetch as unknown as typeof fetch).setLimits({
      actingUserId: 'u-owner',
      storeId: 's-1',
      roleId: 'r-m',
      limits: { priceDrop: 50_000, refund: 0, credit: 100_000, stockLoss: 0, advance: 0 },
    });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/role-limits',
      method: 'PUT',
      headers: { 'X-Acting-User': 'u-owner' },
      body: {
        storeId: 's-1',
        roleId: 'r-m',
        priceDrop: 50_000,
        refund: 0,
        credit: 100_000,
        stockLoss: 0,
        advance: 0,
      },
    });
  });

  test('leaving a store asked again after a lost answer counts as left', async () => {
    const leave = (doFetch: () => Promise<Response>) =>
      admin(doFetch as unknown as typeof fetch).leaveStore({ actingUserId: 'u-owner' });
    await expect(
      leave(async () => jsonResponse(401, { error: { code: 'DEVICE_REVOKED', message: 'x' } })),
    ).resolves.toBeUndefined();
    await expect(
      leave(async () => jsonResponse(403, { error: { code: 'PERMISSION_DENIED', message: 'x' } })),
    ).rejects.toMatchObject({ reason: 'denied' });
  });

  test('renameDevice patches this device’s name', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { deviceId: 'd-1', deviceName: 'Kasir' }));
    await admin(doFetch as unknown as typeof fetch).renameDevice({
      actingUserId: 'u-owner',
      name: 'Kasir',
    });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/devices/me',
      method: 'PATCH',
      headers: { 'X-Acting-User': 'u-owner' },
      body: { deviceName: 'Kasir' },
    });
  });
});

describe('failures', () => {
  const failing = async (doFetch: () => Promise<Response>) => {
    try {
      await admin(doFetch as unknown as typeof fetch).setActive({
        actingUserId: 'u-owner',
        userId: 'u-1',
        active: false,
      });
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(StaffAdminError);
      return staffAdminFailure(error);
    }
    throw new Error('expected a failure');
  };

  test('no answer is offline; the error envelope decides the rest', async () => {
    expect(await failing(() => Promise.reject(new TypeError('Network request failed')))).toBe(
      'offline',
    );
    expect(await failing(async () => jsonResponse(503, {}))).toBe('offline');
    expect(
      await failing(async () => jsonResponse(409, { error: { code: 'LAST_ADMIN_PROTECTED' } })),
    ).toBe('lastOwner');
    expect(
      await failing(async () => jsonResponse(403, { error: { code: 'PERMISSION_DENIED' } })),
    ).toBe('denied');
    expect(await failing(async () => jsonResponse(429, {}))).toBe('rateLimited');
    expect(await failing(async () => new Response('oops', { status: 500 }))).toBe('unexpected');
  });

  test('no device token sends nothing', async () => {
    const doFetch = vi.fn();
    await expect(
      admin(doFetch as unknown as typeof fetch, null).update({
        actingUserId: 'u-owner',
        userId: 'u-1',
        name: 'X',
      }),
    ).rejects.toBeInstanceOf(StaffAdminError);
    expect(doFetch).not.toHaveBeenCalled();
  });
});

test('a line that takes the change and never answers counts as offline', async () => {
  const hanging = createFetchStaffAdmin({
    baseUrl: 'https://api.example.com',
    deviceToken: () => Promise.resolve('bdt_secret'),
    newId: ids(),
    fetchImpl: (() => new Promise(() => undefined)) as typeof fetch,
    timeoutMs: 20,
  });
  const error: unknown = await hanging
    .update({ actingUserId: 'u-owner', userId: 'u-1', name: 'X' })
    .catch((thrown: unknown) => thrown);
  expect(staffAdminFailure(error)).toBe('offline');
});

describe('proving the acting owner', () => {
  test('the owner’s person session goes with the call', async () => {
    const doFetch = vi.fn(async () => jsonResponse(201, { userId: 'u-new' }));
    const asked: string[] = [];
    await createFetchStaffAdmin({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      personSession: (userId) => {
        asked.push(userId);
        return Promise.resolve('bps_owner');
      },
      newId: ids(),
      fetchImpl: doFetch as unknown as typeof fetch,
    }).create({ actingUserId: 'u-owner', storeId: 's-1', name: 'Rina', roleIds: [] });
    expect(asked).toEqual(['u-owner']);
    expect(sent(doFetch).headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer bdt_secret',
      'X-Acting-User': 'u-owner',
      'X-Person-Session': 'bps_owner',
    });
  });
});

describe('the device list wire', () => {
  test('lists as the owner, leaves out the server signer, and maps the fields', async () => {
    const doFetch = vi.fn(async () =>
      jsonResponse(200, {
        devices: [
          {
            deviceId: 'd-1',
            deviceName: 'HP Ani',
            storeId: 's-1',
            status: 'revoked',
            kind: 'member',
            personalUserId: 'u-ani',
            lastSyncAt: 10,
            lastSeenAt: 11,
            revokedAt: 12,
          },
          {
            deviceId: 'd-sys',
            deviceName: null,
            storeId: null,
            status: 'active',
            kind: 'system',
            personalUserId: null,
            lastSyncAt: null,
            lastSeenAt: null,
            revokedAt: null,
          },
        ],
      }),
    );
    const devices = await admin(doFetch as unknown as typeof fetch).listDevices({
      actingUserId: 'u-owner',
    });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/devices',
      method: 'GET',
      headers: { Authorization: 'Bearer bdt_secret', 'X-Acting-User': 'u-owner' },
      body: undefined,
    });
    expect(devices).toEqual([
      {
        id: 'd-1',
        name: 'HP Ani',
        storeId: 's-1',
        blocked: true,
        blockedAt: 12,
        personalUserId: 'u-ani',
        // From a server that does not say them yet.
        storeName: null,
        personalUserName: null,
        mayMove: false,
        lastSyncAt: 10,
        lastSeenAt: 11,
      },
    ]);
  });

  test('an answer without a list is unexpected, not an empty store', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, {}));
    const error = await admin(doFetch as unknown as typeof fetch)
      .listDevices({ actingUserId: 'u-owner' })
      .catch((e: unknown) => e);
    expect(staffAdminFailure(error)).toBe('unexpected');
  });

  test('block posts the revoke for that device, as the owner', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { deviceId: 'd-1', status: 'revoked' }));
    await admin(doFetch as unknown as typeof fetch).blockDevice({
      actingUserId: 'u-owner',
      deviceId: 'd-1',
    });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/devices/d-1/revoke',
      method: 'POST',
      headers: { 'X-Acting-User': 'u-owner' },
    });
  });
});

describe('an owner’s decision from a shared device', () => {
  const needsPin = () =>
    jsonResponse(403, { error: { code: 'DECISION_PIN_REQUIRED', message: 'x' } });

  test('the server asking for the approval PIN is its own failure, not a refusal of the owner', async () => {
    const doFetch = vi.fn(async () => needsPin());
    const error = await admin(doFetch as unknown as typeof fetch)
      .setActive({ actingUserId: 'u-owner', userId: 'u-1', active: false })
      .catch((e: unknown) => e);
    expect(staffAdminFailure(error)).toBe('needsApprovalPin');
  });

  test('asked through the prompt, the change is sent once more once a decision session opened', async () => {
    let answers = [needsPin(), jsonResponse(200, { userId: 'u-1' })];
    const doFetch = vi.fn(async () => answers.shift()!);
    const ask = vi.fn(async () => true);
    const port = askingDecision(admin(doFetch as unknown as typeof fetch), ask);
    await port.setActive({ actingUserId: 'u-owner', userId: 'u-1', active: false });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(doFetch).toHaveBeenCalledTimes(2);

    // Declined: nothing is sent again, and the screen reads why.
    answers = [needsPin()];
    doFetch.mockClear();
    const declined = askingDecision(admin(doFetch as unknown as typeof fetch), async () => false);
    const error = await declined
      .setActive({ actingUserId: 'u-owner', userId: 'u-1', active: false })
      .catch((e: unknown) => e);
    expect(doFetch).toHaveBeenCalledTimes(1);
    expect(staffAdminFailure(error)).toBe('needsApprovalPin');
  });

  test('a plain refusal never asks for the approval PIN', async () => {
    const doFetch = vi.fn(async () =>
      jsonResponse(403, { error: { code: 'PERMISSION_DENIED', message: 'x' } }),
    );
    const ask = vi.fn(async () => true);
    const error = await askingDecision(admin(doFetch as unknown as typeof fetch), ask)
      .setActive({ actingUserId: 'u-owner', userId: 'u-1', active: false })
      .catch((e: unknown) => e);
    expect(ask).not.toHaveBeenCalled();
    expect(staffAdminFailure(error)).toBe('denied');
  });

  test('a password change posts both passwords as the person, and tells a wrong current one', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { userId: 'u-owner' }));
    await admin(doFetch as unknown as typeof fetch).changePassword({
      actingUserId: 'u-owner',
      currentPassword: 'sandi-lama-2025',
      newPassword: 'kata sandi baru saya',
    });
    expect(sent(doFetch)).toMatchObject({
      url: 'https://api.example.com/v1/auth/password',
      method: 'POST',
      body: {
        currentPassword: 'sandi-lama-2025',
        newPassword: 'kata sandi baru saya',
        key: 'id-1',
      },
    });
    expect(sent(doFetch).headers['X-Acting-User']).toBe('u-owner');

    const refuse = (status: number, code: string) =>
      admin(
        vi.fn(async () =>
          jsonResponse(status, { error: { code, message: 'x' } }),
        ) as unknown as typeof fetch,
      )
        .changePassword({ actingUserId: 'u-owner', currentPassword: 'a', newPassword: 'b' })
        .catch((e: unknown) => passwordChangeFailure(e));
    expect(await refuse(401, 'AUTH_INVALID_CREDENTIALS')).toBe('wrongPassword');
    expect(await refuse(429, 'RATE_LIMITED')).toBe('rateLimited');
  });

  test('a password change asked again after a lost answer is the same request, until answered', async () => {
    const keys: unknown[] = [];
    const answers = [null, 200, 401, 200];
    const port = admin((async (_url: string, init: RequestInit) => {
      keys.push((JSON.parse(init.body as string) as { key: unknown }).key);
      const status = answers.shift();
      if (status === null) throw new TypeError('dropped');
      return jsonResponse(status!, { error: { code: 'AUTH_INVALID_CREDENTIALS', message: 'x' } });
    }) as unknown as typeof fetch);
    const change = () =>
      port
        .changePassword({ actingUserId: 'u-owner', currentPassword: 'a', newPassword: 'b' })
        .catch(() => undefined);
    for (let i = 0; i < 4; i += 1) await change();
    expect(keys).toEqual(['id-1', 'id-1', 'id-2', 'id-3']);
  });
});
