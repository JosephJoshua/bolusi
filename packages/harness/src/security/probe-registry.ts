// SEC-TENANT-04's probe registry (security-guide §8.2): one row per registered endpoint declaring
// what an out-of-scope caller must see, and how to ask.
//
// The expectations are NOT a transcript of what the server does today — they are read off
// security-guide §2.2's rule table and api/00 §7's code registry, so a route that DRIFTS away from
// the table fails here. (It already caught one: see the `POST /v1/media/:id/init` row.)
//
// The registry is total in both directions — `unmappedEndpoints` fails on an endpoint with no row
// (unknown != skipped, §8.2: future endpoints must register probes) and `staleProbeKeys` fails on
// a row for an endpoint that no longer exists.
import type {
  EndpointKey,
  EndpointProbes,
  ExistenceException,
  ProbeContext,
  ProbeRegistry,
  ProbeRequest,
} from './route-walker.js';

const JSON_CT = { 'Content-Type': 'application/json' } as const;

/** A 16-byte salt / 32-byte hash the `PinVerifierSchema` refinements accept (no real material). */
const DUMMY_VERIFIER = {
  algorithm: 'argon2id',
  saltB64: Buffer.alloc(16, 1).toString('base64'),
  mKiB: 32768,
  t: 3,
  p: 1,
  hashB64: Buffer.alloc(32, 2).toString('base64'),
  asOf: { timestamp: 1, deviceId: '0e111111-1111-7111-8111-111111111111', seq: 1 },
} as const;
// The server dates a new PIN itself, so none is sent.
const FORGOTTEN_PIN_BODY = JSON.stringify({
  password: 'probe-password-1',
  verifier: { ...DUMMY_VERIFIER, asOf: undefined },
});

const NOT_FOUND = { status: 404, code: 'NOT_FOUND' } as const;
const PERMISSION_DENIED = { status: 403, code: 'PERMISSION_DENIED' } as const;
const ACTING_USER_INVALID = { status: 403, code: 'ACTING_USER_INVALID' } as const;
const MEDIA_NOT_FOUND = { status: 404, code: 'MEDIA_NOT_FOUND' } as const;
const AUTH_TOKEN_MISSING = { status: 401, code: 'AUTH_TOKEN_MISSING' } as const;

const RULE_CROSS_TENANT =
  'security-guide §2.2 row 1 — a cross-tenant id is never confirmed to exist';
const RULE_UNASSIGNED_STORE =
  'security-guide §2.2 row 2 — an unassigned store is a permission error, never an empty result';
const RULE_LIST_SCOPE =
  'security-guide §2.2 row 4 — an unauthorized list scope is 403, never a silently-filtered 200 []';
const RULE_MEDIA_EXCEPTION =
  'security-guide §2.2 documented exception + SEC-MEDIA-03 — every out-of-scope media id is one indistinguishable 404';
const RULE_UNAUTH = 'api/00 §3/§7 — no credentials reaches no handler';
const RULE_HANDOFF_OWNER =
  'a phone handoff pairing belongs to the PC that made it; any other device gets the cross-tenant 404';

const RULE_QRIS_STORE =
  'a QRIS account or QR is set up and followed from a device of its own store; any other store gets the cross-tenant 404';

/**
 * Device bearer + the acting-user claim the control-plane routes need (api/02-auth §4.5), with the
 * prober's server-checked person session when it acts as itself (auth/acting-user.ts). Anyone else
 * is claimed bare, which the server refuses as unproven.
 */
/** One JPEG of a single dot, as a profile photo is sent. */
const TINY_JPEG = '/9j/wAALCAABAAEBAREA/9oACAEBAAA/AAD/2Q==';

const actingHeaders = (ctx: ProbeContext, userId: string): Record<string, string> => ({
  Authorization: ctx.tenantAAuth,
  'X-Acting-User': userId,
  ...(userId === ctx.tenantAUserId ? { 'X-Person-Session': ctx.tenantAPersonSession } : {}),
  ...JSON_CT,
});

const deviceHeaders = (ctx: ProbeContext): Record<string, string> => ({
  Authorization: ctx.tenantAAuth,
  ...JSON_CT,
});

/** The `unauthenticated` leg is mechanical for every bearer-guarded route: same request, no token. */
function unauthLeg(
  method: string,
  path: (ctx: ProbeContext) => string,
): EndpointProbes['unauthenticatedRequest'] {
  return (ctx) => ({
    path: path(ctx),
    init: { method, headers: { ...JSON_CT }, ...(method === 'GET' ? {} : { body: '{}' }) },
  });
}

const UNAUTH_DENIED = {
  kind: 'denied',
  verdict: AUTH_TOKEN_MISSING,
  rule: RULE_UNAUTH,
} as const;

const mediaInitBody = (ctx: ProbeContext): string =>
  JSON.stringify({
    sizeBytes: 1024,
    sha256: '0'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    metadata: {
      capturedAt: 1,
      userId: ctx.tenantAUserId,
      deviceId: ctx.tenantADeviceId,
      location: null,
    },
  });

/** The four media legs share one shape: swap the `:id`, expect the one indistinguishable 404. */
function mediaProbes(
  method: string,
  suffix: string,
  body?: (ctx: ProbeContext) => NonNullable<RequestInit['body']>,
): EndpointProbes {
  const build = (ctx: ProbeContext, id: string) => ({
    path: `/v1/media/${id}${suffix}`,
    init: {
      method,
      headers: body === undefined ? { Authorization: ctx.tenantAAuth } : deviceHeaders(ctx),
      ...(body === undefined ? {} : { body: body(ctx) }),
    },
    foreignId: id,
  });
  return {
    crossTenant: { kind: 'denied', verdict: MEDIA_NOT_FOUND, rule: RULE_MEDIA_EXCEPTION },
    crossTenantRequest: (ctx) => build(ctx, ctx.tenantBMediaId),
    unassignedStore: { kind: 'denied', verdict: MEDIA_NOT_FOUND, rule: RULE_MEDIA_EXCEPTION },
    unassignedStoreRequest: (ctx) => build(ctx, ctx.tenantAStore2MediaId),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(method, (ctx) => `/v1/media/${ctx.tenantBMediaId}${suffix}`),
  };
}

/**
 * The PC's handoff legs: another device's pairing is the same `404` as one that never existed,
 * whichever tenant or store that device is in.
 */
function handoffProbes(method: string, suffix: string, body?: string): EndpointProbes {
  const build = (ctx: ProbeContext, id: string) => ({
    path: `/v1/handoff/${id}${suffix}`,
    init: {
      method,
      headers: deviceHeaders(ctx),
      ...(body === undefined ? {} : { body }),
    },
    foreignId: id,
  });
  return {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => build(ctx, ctx.tenantBHandoffId),
    unassignedStore: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_HANDOFF_OWNER },
    unassignedStoreRequest: (ctx) => build(ctx, ctx.tenantAStore2HandoffId),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      method,
      (ctx) => `/v1/handoff/${ctx.tenantBHandoffId}${suffix}`,
    ),
  };
}

/** What a waiting browser does with its own request: collects it or takes it back. */
function claimProbes(path: string): EndpointProbes {
  return {
    // No token: the browser's secret is the credential, looked up only inside the business named.
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path,
      init: {
        method: 'POST',
        headers: { ...JSON_CT },
        body: JSON.stringify({
          tenantId: ctx.tenantBTenantId,
          deviceId: ctx.tenantBDeviceId,
          key: 'sec-tenant-04-claim-cross-tenant',
        }),
      },
      foreignId: ctx.tenantBTenantId,
    }),
    unassignedStore: { kind: 'absent', reason: 'a claim carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt like login: the cross-tenant leg above already issues it with no credentials',
    },
    unauthenticatedRequest: unauthLeg('POST', () => path),
  };
}

/** An owner's decision on a browser request, addressed by the request's id. */
function requestDecisionProbes(decision: 'approve' | 'refuse'): EndpointProbes {
  const path = (id: string) => `/v1/devices/requests/${id}/${decision}`;
  return {
    // Any id outside this business reads as absent; a tenant-B device id stands in for one.
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: path(ctx.tenantBDeviceId),
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBDeviceId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the store is the request’s own, checked with auth.device_enroll there (device-requests.test.ts)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', (ctx) => path(ctx.tenantBDeviceId)),
  };
}

/** Someone's web sign-in, addressed by their user id, as the signed-in person on the store-1 device. */
function webLoginProbes(method: string, suffix: string, body?: string): EndpointProbes {
  const build = (ctx: ProbeContext, id: string) => ({
    path: `/v1/users/${id}/web-login${suffix}`,
    init: {
      method,
      headers: {
        ...actingHeaders(ctx, ctx.tenantAUserId),
        ...(body === undefined ? {} : JSON_CT),
      },
      ...(body === undefined ? {} : { body }),
    },
  });
  return {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      ...build(ctx, ctx.tenantBUserId),
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => build(ctx, ctx.tenantAStore2UserId),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      method,
      (ctx) => `/v1/users/${ctx.tenantBUserId}/web-login${suffix}`,
    ),
  };
}

/** A QRIS account or QR addressed by id, as the signed-in person on the store-1 device. */
function qrisProbes(
  method: string,
  path: (id: string) => string,
  ids: {
    readonly foreign: (ctx: ProbeContext) => string;
    readonly store2: (ctx: ProbeContext) => string;
  },
  body?: string,
): EndpointProbes {
  const build = (ctx: ProbeContext, id: string) => ({
    path: path(id),
    init: {
      method,
      headers: actingHeaders(ctx, ctx.tenantAUserId),
      ...(body === undefined ? {} : { body }),
    },
    foreignId: id,
  });
  return {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => build(ctx, ids.foreign(ctx)),
    unassignedStore: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_QRIS_STORE },
    unassignedStoreRequest: (ctx) => build(ctx, ids.store2(ctx)),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(method, (ctx) => path(ids.foreign(ctx))),
  };
}

const QRIS_ACCOUNT = {
  foreign: (ctx: ProbeContext) => ctx.tenantBQrisAccountId,
  store2: (ctx: ProbeContext) => ctx.tenantAStore2QrisAccountId,
};
const QRIS_CHARGE = {
  foreign: (ctx: ProbeContext) => ctx.tenantBQrisChargeId,
  store2: (ctx: ProbeContext) => ctx.tenantAStore2QrisChargeId,
};

/** The phone page routes take no bearer: the pairing's 24-byte random key in the path is the credential. */
const PHONE_PAGE: EndpointProbes = {
  crossTenant: {
    kind: 'absent',
    reason:
      'no tenant-scoped id: the key alone names one live pairing, and a wrong or ended key is one bare 410 (apps/server handoff.test.ts)',
  },
  unassignedStore: { kind: 'absent', reason: 'same — the key carries no store scope' },
  unauthenticated: {
    kind: 'absent',
    reason:
      'bearer-exempt by design: the store phone has no device token; the unguessable key opens the page once, then only that browser (its HttpOnly phone cookie) may use the pairing',
  },
  unauthenticatedRequest: unauthLeg('GET', () => `/h/${'A'.repeat(32)}`),
};

export const PROBE_REGISTRY: ProbeRegistry = {
  // ── auth ──────────────────────────────────────────────────────────────────────────────────────
  'POST /v1/auth/login': {
    // The one cross-tenant lookup by design (D14). A tenant-B login identifier must be
    // indistinguishable from an unknown one — the handler runs the dummy KDF for exactly this.
    crossTenant: {
      kind: 'denied',
      verdict: { status: 401, code: 'AUTH_INVALID_CREDENTIALS' },
      rule: RULE_CROSS_TENANT,
    },
    crossTenantRequest: (ctx) => ({
      path: '/v1/auth/login',
      init: {
        method: 'POST',
        headers: { ...JSON_CT },
        body: JSON.stringify({
          loginIdentifier: ctx.tenantBLoginIdentifier,
          password: 'not-the-password',
        }),
      },
      foreignId: ctx.tenantBLoginIdentifier,
    }),
    unassignedStore: { kind: 'absent', reason: 'login carries no store scope (api/02-auth §4.2)' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'the only bearer-exempt /v1 route (api/00 §1/§3) — the cross-tenant leg above already issues it with no credentials',
    },
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/auth/login'),
  },
  'POST /v1/auth/claim': claimProbes('/v1/auth/claim'),
  'POST /v1/auth/claim/withdraw': claimProbes('/v1/auth/claim/withdraw'),
  'POST /v1/auth/password': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/auth/password',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ currentPassword: 'aaaaaaaaaaaa', newPassword: 'bbbbbbbbbbbb' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'self-scoped: the password changed is the acting user’s own (api/02-auth §5.4)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/auth/password'),
  },

  // ── devices ───────────────────────────────────────────────────────────────────────────────────
  'GET /v1/devices': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/devices',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    // The §2.2 row-4 leg: the acting user holds `auth.device_read` in no store, so the list scope
    // is unauthorized. A silently-filtered `200 []` here would be the FR-1036 leak.
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_LIST_SCOPE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/devices',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/devices'),
  },
  'POST /v1/devices/enroll': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/devices/enroll',
      init: {
        method: 'POST',
        headers: {
          Authorization: ctx.tenantAControlAuth,
          'Idempotency-Key': 'sec-tenant-04-cross-tenant',
          ...JSON_CT,
        },
        body: JSON.stringify({
          deviceId: ctx.nonexistentId,
          devicePublicKeyB64: Buffer.alloc(32, 9).toString('base64'),
          storeId: ctx.tenantBStoreId,
          deviceName: 'probe',
          platform: 'android',
          appVersion: '0.0.0',
        }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/devices/enroll',
      init: {
        method: 'POST',
        headers: {
          Authorization: ctx.tenantAControlAuth,
          'Idempotency-Key': 'sec-tenant-04-unassigned-store',
          ...JSON_CT,
        },
        body: JSON.stringify({
          deviceId: ctx.nonexistentId,
          devicePublicKeyB64: Buffer.alloc(32, 9).toString('base64'),
          storeId: ctx.tenantAStore2Id,
          deviceName: 'probe',
          platform: 'android',
          appVersion: '0.0.0',
        }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/devices/enroll'),
  },
  'POST /v1/devices/requests': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/devices/requests',
      init: {
        method: 'POST',
        headers: {
          Authorization: ctx.tenantAControlAuth,
          'Idempotency-Key': 'sec-tenant-04-request-cross-tenant',
          ...JSON_CT,
        },
        body: JSON.stringify({
          deviceId: ctx.nonexistentId,
          devicePublicKeyB64: Buffer.alloc(32, 9).toString('base64'),
          storeId: ctx.tenantBStoreId,
          deviceName: 'probe',
          platform: 'web',
          appVersion: '0.0.0',
        }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/devices/requests',
      init: {
        method: 'POST',
        headers: {
          Authorization: ctx.tenantAControlAuth,
          'Idempotency-Key': 'sec-tenant-04-request-unassigned',
          ...JSON_CT,
        },
        body: JSON.stringify({
          deviceId: ctx.nonexistentId,
          devicePublicKeyB64: Buffer.alloc(32, 9).toString('base64'),
          storeId: ctx.tenantAStore2Id,
          deviceName: 'probe',
          platform: 'web',
          appVersion: '0.0.0',
        }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/devices/requests'),
  },
  'GET /v1/devices/requests': {
    crossTenant: {
      kind: 'absent',
      reason:
        'addresses no client-supplied id: the requests of the stores the acting user decides for',
    },
    // The acting user may approve in no store: a list-scope denial, as GET /v1/devices makes.
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_LIST_SCOPE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/devices/requests',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/devices/requests'),
  },
  'POST /v1/devices/requests/:requestId/approve': requestDecisionProbes('approve'),
  'POST /v1/devices/requests/:requestId/refuse': requestDecisionProbes('refuse'),
  'GET /v1/devices/me/bundle': {
    crossTenant: {
      kind: 'absent',
      reason:
        'addresses no client-supplied id: the bundle is the bearer device’s own store (api/02-auth §5.2)',
    },
    unassignedStore: {
      kind: 'absent',
      reason: 'same — the store is the bearer device’s, not a request parameter',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/devices/me/bundle'),
  },
  'GET /v1/catalog/phones': {
    crossTenant: {
      kind: 'absent',
      reason: 'the phone catalog is global reference data with no tenant (migration 0016)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the catalog has no store scope' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/catalog/phones'),
  },
  'GET /v1/catalog/phones/:id/photo': {
    crossTenant: {
      kind: 'absent',
      reason: 'a catalog model id names global reference data, not a tenant’s row',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the catalog has no store scope' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/catalog/phones/1/photo'),
  },
  'GET /v1/devices/me': {
    crossTenant: {
      kind: 'absent',
      reason:
        'addresses no client-supplied id: reports the bearer device itself (api/02-auth §7.3)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — no store parameter exists on this route' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/devices/me'),
  },
  'POST /v1/devices/me/sign-out': {
    crossTenant: {
      kind: 'absent',
      reason:
        'ends the bearer device’s own registration; no client-supplied device or store id exists',
    },
    unassignedStore: { kind: 'absent', reason: 'same — no store parameter exists on this route' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/devices/me/sign-out'),
  },
  'POST /v1/devices/me/leave': {
    // Asked for by the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/devices/me/leave',
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'ends the bearer device’s own registration; no store parameter exists on this route',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/devices/me/leave'),
  },
  'PATCH /v1/devices/me': {
    crossTenant: {
      kind: 'absent',
      reason: 'renames the bearer device itself; no client-supplied device or store id exists',
    },
    unassignedStore: {
      kind: 'absent',
      reason: 'same — the store is the bearer device’s, checked against the acting user’s grants',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PATCH', () => '/v1/devices/me'),
  },
  'POST /v1/devices/:deviceId/revoke': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/devices/${ctx.tenantBDeviceId}/revoke`,
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBDeviceId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/devices/${ctx.tenantAStore2DeviceId}/revoke`,
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', (ctx) => `/v1/devices/${ctx.tenantBDeviceId}/revoke`),
  },

  // ── users ─────────────────────────────────────────────────────────────────────────────────────
  'POST /v1/users': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/users',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          name: 'probe',
          loginIdentifier: null,
          password: null,
          storeIds: [ctx.tenantBStoreId],
          roleIds: [ctx.nonexistentId],
          pinVerifier: null,
        }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/users',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          name: 'probe',
          loginIdentifier: null,
          password: null,
          storeIds: [ctx.tenantAStore2Id],
          roleIds: [ctx.nonexistentId],
          pinVerifier: null,
        }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/users'),
  },
  'PATCH /v1/users/:userId': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}`,
      init: {
        method: 'PATCH',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ name: 'probe' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}`,
      init: {
        method: 'PATCH',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ name: 'probe' }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PATCH', (ctx) => `/v1/users/${ctx.tenantBUserId}`),
  },
  'POST /v1/users/:userId/deactivate': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/deactivate`,
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/deactivate`,
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', (ctx) => `/v1/users/${ctx.tenantBUserId}/deactivate`),
  },
  // Asked before moving someone between stores: only the asker's own stores and people are listed.
  'GET /v1/users/workplaces': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/users/workplaces',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the list holds only the stores where the acting user may change staff; none at all is refused (403), never an empty list',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/users/workplaces'),
  },
  // Asked before deactivating someone: another business's person is not found, as deactivating
  // them is; a person of a store the asker may not deactivate staff at is refused.
  'GET /v1/users/:userId/unsynced-devices': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/unsynced-devices`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/unsynced-devices`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/v1/users/${ctx.tenantBUserId}/unsynced-devices`,
    ),
  },
  // "Riwayat perubahan" (routes/audit.ts).
  'GET /v1/audit': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/audit',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/audit?storeIds=${ctx.tenantAStore2Id}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/audit'),
  },
  // Work of staff who left (routes/held-work.ts).
  'GET /v1/held-work': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/held-work',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the list holds only the stores where the acting user may deactivate staff; none at all is refused (403), never an empty list',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/held-work'),
  },
  'POST /v1/held-work/decide': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/held-work/decide',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          deviceId: ctx.tenantBDeviceId,
          userId: ctx.tenantBUserId,
          storeId: ctx.tenantBStoreId,
          decision: 'decline',
        }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/held-work/decide',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          deviceId: ctx.tenantAStore2DeviceId,
          userId: ctx.tenantAStore2UserId,
          storeId: ctx.tenantAStore2Id,
          decision: 'decline',
        }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/held-work/decide'),
  },
  'PUT /v1/role-limits': {
    // The store is another business's: refused as a denial, never a 404 that confirms it exists.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/role-limits',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          storeId: ctx.tenantBStoreId,
          roleId: ctx.nonexistentId,
          priceDrop: 1,
          refund: 1,
          credit: 1,
          stockLoss: 1,
          advance: 1,
        }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/role-limits',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          storeId: ctx.tenantAStore2Id,
          roleId: ctx.nonexistentId,
          priceDrop: 1,
          refund: 1,
          credit: 1,
          stockLoss: 1,
          advance: 1,
        }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', () => '/v1/role-limits'),
  },
  'GET /v1/ai/usage': {
    // Spending is read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/usage',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: the answer covers only the stores where the caller sets limits',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/usage'),
  },
  'GET /v1/ai/cash/late-devices': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/cash/late-devices',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no store parameter: the store is the bearer device’s own',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/cash/late-devices'),
  },
  'GET /v1/ai/stock/often-faulty': {
    // Sering rusak is read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/stock/often-faulty',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'every store of the business is counted by design (counts only, never a cost), for whoever orders parts',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/stock/often-faulty'),
  },
  'GET /v1/pay/own': {
    // Pay is read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/pay/own?at=0',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: the answer is the caller’s own pay at the device’s store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/pay/own?at=0'),
  },
  'GET /v1/pay/elsewhere-days': {
    // Read as the acting person, who must keep the Absensi of the store asked about.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    crossTenantRequest: (ctx) => ({
      path: `/v1/pay/elsewhere-days?month=2026-12&storeId=${ctx.tenantBStoreId}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/pay/elsewhere-days?month=2026-12&storeId=${ctx.tenantAStore2Id}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/v1/pay/elsewhere-days?month=2026-12&storeId=${ctx.tenantBStoreId}`,
    ),
  },
  'POST /v1/chat/sync': {
    // Chat is read and written as the acting person; another business's person is not one of
    // this device's, so nothing of either business's talk is reached.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/sync',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ cursor: 0, want: [], changes: [] }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/chat/sync'),
  },
  'POST /v1/chat/search': {
    // A search reads as the acting person, and only the conversations that person is in.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/search',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ text: 'a' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/chat/search'),
  },
  'POST /v1/chat/active': {
    // Said and asked as the acting person, for a conversation that person is in.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/active',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ active: true }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/chat/active'),
  },
  'POST /v1/chat/typing': {
    // Said and asked as the acting person, for a conversation that person is in.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/typing',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({
          conversationId: '00000000-0000-7000-8000-000000000001',
          typing: true,
        }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/chat/typing'),
  },
  'POST /v1/chat/presence': {
    // Said and asked as the acting person, for a conversation that person is in.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/presence',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ conversationId: '00000000-0000-7000-8000-000000000001' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/chat/presence'),
  },
  'GET /v1/chat/people': {
    // Chat is read and written as the acting person; another business's person is not one of
    // this device's, so nothing of either business's talk is reached.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/people',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/chat/people'),
  },
  'GET /v1/chat/conversations/:id/messages': {
    // Chat is read and written as the acting person; another business's person is not one of
    // this device's, so nothing of either business's talk is reached.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/conversations/00000000-0000-7000-8000-000000000001/messages?before=1&limit=1',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/chat/conversations/00000000-0000-7000-8000-000000000001/messages?before=1&limit=1',
    ),
  },
  'GET /v1/chat/conversations/:id/day': {
    // Chat is read and written as the acting person; another business's person is not one of
    // this device's, so nothing of either business's talk is reached.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/conversations/00000000-0000-7000-8000-000000000001/day?day=2026-12-01',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/chat/conversations/00000000-0000-7000-8000-000000000001/day?day=2026-12-01',
    ),
  },
  'GET /v1/chat/messages/:id/versions': {
    // Chat is read and written as the acting person; another business's person is not one of
    // this device's, so nothing of either business's talk is reached.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/messages/00000000-0000-7000-8000-000000000001/versions',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: a conversation is reached by being in it, not by a store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/chat/messages/00000000-0000-7000-8000-000000000001/versions',
    ),
  },
  'GET /v1/chat/all': {
    // Chat is read and written as the acting person; another business's person is not one of
    // this device's, so nothing of either business's talk is reached.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/all',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'no scope parameter: the conversations an owner looks over follow where they hold the right',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/chat/all'),
  },
  'POST /v1/chat/all/search': {
    // Asked as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/all/search',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ text: 'nota' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'no scope parameter: the conversations an owner looks over follow where they hold the right',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/chat/all/search'),
  },
  'GET /v1/chat/all/:id/messages': {
    // Chat is read and written as the acting person; another business's person is not one of
    // this device's, so nothing of either business's talk is reached.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/chat/all/00000000-0000-7000-8000-000000000001/messages?before=1&limit=1',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'no scope parameter: the conversations an owner looks over follow where they hold the right',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/chat/all/00000000-0000-7000-8000-000000000001/messages?before=1&limit=1',
    ),
  },
  'GET /v1/people/:id/photo': {
    // Seen, set and removed as the acting person; another business's person is not one of this
    // device's (people.test.ts covers whose photo each may see and remove).
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/people/00000000-0000-7000-8000-000000000001/photo',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: anyone in the business may see a photo, and each sets their own',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/people/00000000-0000-7000-8000-000000000001/photo',
    ),
  },
  'PUT /v1/people/me/photo': {
    // Seen, set and removed as the acting person; another business's person is not one of this
    // device's (people.test.ts covers whose photo each may see and remove).
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/people/me/photo',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ jpeg: TINY_JPEG }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: anyone in the business may see a photo, and each sets their own',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', () => '/v1/people/me/photo'),
  },
  'DELETE /v1/people/:id/photo': {
    // Seen, set and removed as the acting person; another business's person is not one of this
    // device's (people.test.ts covers whose photo each may see and remove).
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/people/00000000-0000-7000-8000-000000000001/photo',
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: anyone in the business may see a photo, and each sets their own',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'DELETE',
      () => '/v1/people/00000000-0000-7000-8000-000000000001/photo',
    ),
  },
  'PUT /v1/ai/limits': {
    // The store is another business's: refused as a denial, never a 404 that confirms it exists.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/limits',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ scope: 'store', scopeId: ctx.tenantBStoreId, monthlyRp: 1 }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: '/v1/ai/limits',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ scope: 'store', scopeId: ctx.tenantAStore2Id, monthlyRp: 1 }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', () => '/v1/ai/limits'),
  },
  'POST /v1/ai/read/nota': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/read/nota',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ mediaId: ctx.tenantBUserId }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: only a photo from the device's own store is read",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/read/nota'),
  },
  'POST /v1/ai/read/count-sheet': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/read/count-sheet',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ mediaId: ctx.tenantBUserId }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: only a photo from the device's own store is read",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/read/count-sheet'),
  },
  'POST /v1/ai/check/handover-photo': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/check/handover-photo',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ ticketId: ctx.tenantBUserId, mediaId: ctx.tenantBUserId }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: only a servisan of the device's own store is looked at",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/check/handover-photo'),
  },
  'POST /v1/ai/read/ktp': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/read/ktp',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ mimeType: 'image/jpeg', image: 'AAAA' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: the asker must sell at the device's own store",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/read/ktp'),
  },
  'POST /v1/ai/read/price-list': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/read/price-list',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ mediaId: ctx.tenantBUserId }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: only a photo from the device's own store is read",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/read/price-list'),
  },
  'GET /v1/ai/ask/:askId': {
    // A question is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/ask/${ctx.tenantBUserId}`,
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a question is the person's own; its answer is checked per store when read",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', (ctx) => `/v1/ai/ask/${ctx.tenantBUserId}`),
  },
  'DELETE /v1/ai/ask/:askId': {
    // A question is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/ask/${ctx.tenantBUserId}`,
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a question is the person's own; its answer is checked per store when read",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('DELETE', (ctx) => `/v1/ai/ask/${ctx.tenantBUserId}`),
  },
  'POST /v1/ai/ask': {
    // Asked as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/ask',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ question: 'Berapa servisan hari ini?' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the stores are the ones the acting person may read, checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/ask'),
  },
  'POST /v1/ai/transcribe': {
    // Written down as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/transcribe',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ mimeType: 'audio/webm', audio: 'AAAA' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'nothing of a store is read; the asker needs Tanya AI at some store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/transcribe'),
  },
  'POST /v1/ai/measure': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/measure',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({
          measure: 'repair.received',
          from: '2026-11-30',
          to: '2026-11-30',
          by: 'total',
          storeIds: [ctx.tenantBUserId],
        }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the stores are the ones the acting person may read, checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/measure'),
  },
  'POST /v1/ai/overview': {
    // Beranda's cards are counted as the acting person; another business's person is not one of
    // this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/overview',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ period: 'today' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'each card covers only the stores the acting person may read, checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/overview'),
  },
  'POST /v1/ai/overview/records': {
    // The records behind a Beranda figure are read as the acting person; another business's person
    // is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/overview/records',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ period: 'today', card: 'payments', figure: 'main' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the records cover only the stores the acting person may read, checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/overview/records'),
  },
  'POST /v1/ai/reports': {
    // Laporan is counted as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/reports',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ report: 'stores', from: '2026-11-01', to: '2026-11-30' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'a report covers only the stores the acting person may read, each column checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/reports'),
  },
  'POST /v1/ai/stock/elsewhere': {
    // Stok di toko lain is read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/stock/elsewhere',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ itemIds: ['0190a000-0000-7000-8000-000000000001'] }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'every store of the business is counted by design (pieces only, never a cost), for whoever reads Barang',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/stock/elsewhere'),
  },
  'POST /v1/ai/statement/elsewhere': {
    // A shared account's statement is asked as the acting person, never another business's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/statement/elsewhere',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({
          bankId: '0190a000-0000-7000-8000-000000000001',
          qrisIds: [],
          from: 0,
          before: 1,
        }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'names an account, not a store: refused unless the person may tick payments at every store using it',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/statement/elsewhere'),
  },
  'POST /v1/ai/reports/month': {
    // Tutup bulan is asked as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/reports/month',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ month: '2026-11', action: 'close' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'a month closes for the whole business, only for a person who keeps every store’s books',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/reports/month'),
  },
  'PUT /v1/ai/reports/tax': {
    // Pajak settings are changed as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/reports/tax',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ settings: { form: 'person', pkp: false } }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'tax is set for the whole business, only by a person who keeps every store’s books',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', () => '/v1/ai/reports/tax'),
  },
  'POST /v1/ai/ahead': {
    // The forecast is counted as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/ahead',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({}),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the forecast covers only the stores whose books the acting person keeps',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/ahead'),
  },
  'POST /v1/ai/ahead/spend': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/ahead/spend',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ kind: 'owner', amount: 1_000_000 }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the forecast covers only the stores whose books the acting person keeps',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/ahead/spend'),
  },
  'PUT /v1/ai/ahead/settings': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/ahead/settings',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ payday: 1, safe: null }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'set for the whole business, only by a person who keeps every store’s books',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', () => '/v1/ai/ahead/settings'),
  },
  'GET /v1/ai/summary': {
    // The summary is counted as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/summary',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the summary covers only the stores the acting person may read, checked per measure',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/summary'),
  },
  'POST /v1/ai/summary/open': {
    // The summary conversation is the acting person's own; another business's person is not one
    // of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/summary/open',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({}),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the summary covers only the stores the acting person may read, checked per measure',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/summary/open'),
  },
  'GET /v1/ai/charts': {
    // Saved charts are the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/charts',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'a chart is counted only over the stores the acting person may read, checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/charts'),
  },
  'POST /v1/ai/charts': {
    // Saved charts are the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/charts',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({
          measure: 'repair.received',
          by: 'total',
          period: { kind: 'month' },
        }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'a chart is counted only over the stores the acting person may read, checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/charts'),
  },
  'DELETE /v1/ai/charts/:id': {
    // Saved charts are the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/charts/${ctx.tenantBUserId}`,
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'a chart is counted only over the stores the acting person may read, checked per store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('DELETE', (ctx) => `/v1/ai/charts/${ctx.tenantBUserId}`),
  },
  'GET /v1/ai/conversations': {
    // A conversation is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/conversations',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a conversation is the person's own; its figures are checked per store when opened",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/conversations'),
  },
  'GET /v1/ai/conversations/:id': {
    // A conversation is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/conversations/${ctx.tenantBUserId}`,
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a conversation is the person's own; its figures are checked per store when opened",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', (ctx) => `/v1/ai/conversations/${ctx.tenantBUserId}`),
  },
  'GET /v1/ai/conversations/:id/photos/:photoId': {
    // A photo is read only in the acting person's own conversation; another business's person is
    // not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/conversations/${ctx.tenantBUserId}/photos/${ctx.tenantBUserId}`,
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a photo is in the person's own conversation, not in a store",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/v1/ai/conversations/${ctx.tenantBUserId}/photos/${ctx.tenantBUserId}`,
    ),
  },
  'DELETE /v1/ai/conversations/:id': {
    // A conversation is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/conversations/${ctx.tenantBUserId}`,
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a conversation is the person's own; its figures are checked per store when opened",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'DELETE',
      (ctx) => `/v1/ai/conversations/${ctx.tenantBUserId}`,
    ),
  },
  'PUT /v1/ai/conversations/:id/turns/:turnId/feedback': {
    // A conversation is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/conversations/${ctx.tenantBUserId}/turns/${ctx.tenantBUserId}/feedback`,
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ helpful: true }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a conversation is the person's own; its figures are checked per store when opened",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'PUT',
      (ctx) => `/v1/ai/conversations/${ctx.tenantBUserId}/turns/${ctx.tenantBUserId}/feedback`,
    ),
  },
  'DELETE /v1/ai/conversations/:id/turns/:turnId/draft': {
    // A conversation is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/conversations/${ctx.tenantBUserId}/turns/${ctx.tenantBUserId}/draft`,
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "a conversation is the person's own; its figures are checked per store when opened",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'DELETE',
      (ctx) => `/v1/ai/conversations/${ctx.tenantBUserId}/turns/${ctx.tenantBUserId}/draft`,
    ),
  },
  'GET /v1/ai/memories': {
    // What is remembered is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/memories',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: what is remembered is the person's own",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/memories'),
  },
  'DELETE /v1/ai/memories/:id': {
    // What is remembered is the acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/memories/${ctx.tenantBUserId}`,
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: what is remembered is the person's own",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('DELETE', (ctx) => `/v1/ai/memories/${ctx.tenantBUserId}`),
  },
  'PUT /v1/ai/memories/learning': {
    // The acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/memories/learning',
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ learns: false }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: what is remembered is the person's own or the whole business's",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', () => '/v1/ai/memories/learning'),
  },
  'GET /v1/ai/reminders': {
    // The acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/reminders',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: a reminder is the person's own",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/ai/reminders'),
  },
  'POST /v1/ai/reminders': {
    // The acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/reminders',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ turnId: ctx.tenantBUserId }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: a reminder is the person's own",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/reminders'),
  },
  'PUT /v1/ai/reminders/:id': {
    // The acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/reminders/${ctx.tenantBUserId}`,
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ active: false }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: a reminder is the person's own",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', (ctx) => `/v1/ai/reminders/${ctx.tenantBUserId}`),
  },
  'DELETE /v1/ai/reminders/:id': {
    // The acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/reminders/${ctx.tenantBUserId}`,
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: a reminder is the person's own",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('DELETE', (ctx) => `/v1/ai/reminders/${ctx.tenantBUserId}`),
  },
  'POST /v1/ai/memories/seen': {
    // The acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/memories/seen',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ ids: [ctx.tenantBUserId] }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: what is remembered is the person's own or the whole business's",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/memories/seen'),
  },
  'POST /v1/ai/memories/:id/share': {
    // The acting person's own; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/memories/${ctx.tenantBUserId}/share`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: what is remembered is the person's own or the whole business's",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/v1/ai/memories/${ctx.tenantBUserId}/share`,
    ),
  },
  'PUT /v1/ai/findings/:id/verdict': {
    // Judged as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/ai/findings/${ctx.tenantBUserId}/verdict`,
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ verdict: 'useful' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no store parameter: a finding is judged only when every figure it cites may be read',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'PUT',
      (ctx) => `/v1/ai/findings/${ctx.tenantBUserId}/verdict`,
    ),
  },
  'POST /v1/ai/read/receipt': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/read/receipt',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ mediaId: ctx.tenantBUserId, categories: [] }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: only a photo from the device's own store is read",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/read/receipt'),
  },
  'POST /v1/ai/read/order': {
    // Read as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/ai/read/order',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ mediaId: ctx.tenantBUserId }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: "no store parameter: read at the device's own store, a screenshot only of it",
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/ai/read/order'),
  },
  'POST /v1/roles': {
    // Roles are the business's own; another business's id is refused like one that exists nowhere.
    // (Tenant B has no role the probe fixture names, so its user id stands in as a foreign id.)
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/roles',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ name: 'Probe', copyFromRoleId: ctx.tenantBUserId }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'roles are business-wide; no store parameter exists',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/roles'),
  },
  'PATCH /v1/roles/:roleId': {
    // Roles are the business's own; another business's id is refused like one that exists nowhere.
    // (Tenant B has no role the probe fixture names, so its user id stands in as a foreign id.)
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/roles/${ctx.tenantBUserId}`,
      init: {
        method: 'PATCH',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ limited: true }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'roles are business-wide; no store parameter exists',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PATCH', (ctx) => `/v1/roles/${ctx.tenantBUserId}`),
  },
  'DELETE /v1/roles/:roleId': {
    // Roles are the business's own; another business's id is refused like one that exists nowhere.
    // (Tenant B has no role the probe fixture names, so its user id stands in as a foreign id.)
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/roles/${ctx.tenantBUserId}`,
      init: {
        method: 'DELETE',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'roles are business-wide; no store parameter exists',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('DELETE', (ctx) => `/v1/roles/${ctx.tenantBUserId}`),
  },
  'POST /v1/users/:userId/reactivate': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/reactivate`,
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/reactivate`,
      init: { method: 'POST', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', (ctx) => `/v1/users/${ctx.tenantBUserId}/reactivate`),
  },
  'POST /v1/users/:userId/pin-verifier': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/pin-verifier`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ verifierRef: ctx.nonexistentId, verifier: DUMMY_VERIFIER }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/pin-verifier`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ verifierRef: ctx.nonexistentId, verifier: DUMMY_VERIFIER }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/v1/users/${ctx.tenantBUserId}/pin-verifier`,
    ),
  },

  // Approval PINs: only one's own is set, so any other person, of this tenant or another, is
  // refused alike (apps/server/test/integration/sync/approval-pin.test.ts).
  'PUT /v1/users/:userId/approval-pin': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/approval-pin`,
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ pin: '730264' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/approval-pin`,
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ pin: '730264' }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'PUT',
      (ctx) => `/v1/users/${ctx.tenantBUserId}/approval-pin`,
    ),
  },
  // The server's own check that the phone is this person's (approval-pin.test.ts), before the
  // password: a store's phone and another person's are refused alike.
  'POST /v1/users/:userId/forgotten-pin': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/forgotten-pin`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: FORGOTTEN_PIN_BODY,
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/forgotten-pin`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: FORGOTTEN_PIN_BODY,
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/v1/users/${ctx.tenantBUserId}/forgotten-pin`,
    ),
  },
  'GET /v1/users/:userId/approval-pin': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/approval-pin`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/approval-pin`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/v1/users/${ctx.tenantBUserId}/approval-pin`,
    ),
  },
  'POST /v1/users/:userId/approval-pin/clear': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantBUserId}/approval-pin/clear`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ pin: '730264' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/users/${ctx.tenantAStore2UserId}/approval-pin/clear`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ pin: '730264' }),
      },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/v1/users/${ctx.tenantBUserId}/approval-pin/clear`,
    ),
  },

  'GET /v1/users/:userId/web-login': webLoginProbes('GET', ''),
  'PUT /v1/users/:userId/web-login': webLoginProbes(
    'PUT',
    '',
    JSON.stringify({ loginIdentifier: 'probe-login', password: 'probe-password-1' }),
  ),
  'POST /v1/users/:userId/web-login/clear': webLoginProbes('POST', '/clear'),

  // ── tenant ────────────────────────────────────────────────────────────────────────────────────
  'PATCH /v1/tenant/settings': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/tenant/settings',
      init: {
        method: 'PATCH',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ idleLockSeconds: 300 }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'tenant-scoped setting: the request carries no store id, and `auth.tenant_configure` is satisfied only by a tenant-wide grant (api/02-auth §6.4)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PATCH', () => '/v1/tenant/settings'),
  },

  'POST /v1/tenant/stores': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/tenant/stores',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ name: 'Probe', kind: 'store' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'a new store has no store to be assigned to yet; only the main owner makes one',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/tenant/stores'),
  },
  'GET /v1/tenant/stores/:storeId/closing': {
    // Another business's store is refused like one that exists nowhere.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/tenant/stores/${ctx.tenantBStoreId}/closing`,
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'what keeps a store open is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/v1/tenant/stores/${ctx.tenantBStoreId}/closing`,
    ),
  },
  'POST /v1/tenant/stores/:storeId/close': {
    // Another business's store is refused like one that exists nowhere.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/tenant/stores/${ctx.tenantBStoreId}/close`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ remove: false }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'closing a store is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/v1/tenant/stores/${ctx.tenantBStoreId}/close`,
    ),
  },
  'POST /v1/tenant/stores/:storeId/reopen': {
    // Another business's store is refused like one that exists nowhere.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/tenant/stores/${ctx.tenantBStoreId}/reopen`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'opening a store again is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/v1/tenant/stores/${ctx.tenantBStoreId}/reopen`,
    ),
  },
  'PATCH /v1/tenant/stores/:storeId': {
    // Stores are the business's own; another business's store is refused like one that exists nowhere.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/tenant/stores/${ctx.tenantBStoreId}`,
      init: {
        method: 'PATCH',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ name: 'Probe' }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'renaming is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PATCH', (ctx) => `/v1/tenant/stores/${ctx.tenantBStoreId}`),
  },

  // ── sync ──────────────────────────────────────────────────────────────────────────────────────
  'POST /v1/sync/push': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'SEC-TENANT-04 sync push: an op claiming another tenant is rejected per-op inside the 200 envelope (05 §8/§9) and lands nowhere',
    },
    unassignedStore: {
      kind: 'dedicated',
      assertion: 'same leg — the op’s storeId is scope-validated by the same per-op step',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/sync/push'),
  },
  'POST /v1/sync/pull': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'SEC-TENANT-04 sync pull: the drained page carries zero rows outside the bearer device’s tenant/store (api/01-sync §4.1)',
    },
    unassignedStore: { kind: 'dedicated', assertion: 'same leg — the page is store-scoped too' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/sync/pull'),
  },
  // A new device's ready copy: the offer is built from the bearer device's own tenant, store and
  // read set, and a part is served only to a device whose scope is that copy's
  // (apps/server/test/integration/sync/ready-copy.test.ts).
  'POST /v1/sync/copy': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'ready copy: the offer is computed from the bearer device’s tenant, store and read set only; it takes no id',
    },
    unassignedStore: { kind: 'dedicated', assertion: 'same leg — the copy is per store' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/sync/copy'),
  },
  'GET /v1/sync/copy/:id/:part': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'ready copy: a device of another business asking for a copy’s part gets NOT_FOUND (ready-copy.test.ts)',
    },
    unassignedStore: {
      kind: 'dedicated',
      assertion:
        'same leg — a part is served only to a device whose store and read set match the copy',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/sync/copy/0193a2b4-0000-7000-8000-000000000001/0',
    ),
  },

  // Least-privilege sync: a person proves their PIN to the server on a device of their own tenant.
  // A person of another tenant, or of a store this device does not serve, answers exactly like a
  // wrong PIN (apps/server/test/integration/sync/person-session.test.ts).
  'POST /v1/sync/person-session': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'person-session: a person who does not work at the device’s store, in any tenant, answers AUTH_INVALID_CREDENTIALS like a wrong PIN',
    },
    unassignedStore: {
      kind: 'dedicated',
      assertion: 'same leg — store membership is checked first',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/sync/person-session'),
  },
  'POST /v1/sync/decision-session': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'decision-session: a person who does not work at the device’s store, in any tenant, answers AUTH_INVALID_CREDENTIALS like a wrong approval PIN',
    },
    unassignedStore: {
      kind: 'dedicated',
      assertion: 'same leg — store membership is checked first',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/sync/decision-session'),
  },
  'DELETE /v1/sync/person-session': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'person-session: ending a session matches the token AND the bearer device, so another tenant’s token ends nothing',
    },
    unassignedStore: { kind: 'dedicated', assertion: 'same leg — bound to the bearer device' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('DELETE', () => '/v1/sync/person-session'),
  },

  // ── media (the §2.2 documented exception 1) ───────────────────────────────────────────────────
  //
  // HISTORY (all resolved — kept so the shape is legible, not a live to-do):
  //   * the cross-tenant leg of `POST /v1/media/:id/init` once answered `500 INTERNAL` (a `media.id`
  //     unique violation nothing caught) while the unassigned-store leg answered `404`, distinguishing
  //     "exists in another tenant" from "does not exist". Commit `d12face` folded it to a uniform 404.
  //   * that 404-vs-200 (held vs free) was itself the SEC-TENANT-04 oracle task 141a's sweep pinned in
  //     `KNOWN_EXISTENCE_CONTROL_DIFFERENCES`. Task 170 / D23 §2 REMOVED it by tenant-scoping the id
  //     (uniqueness `(tenant_id, id)`, migration 0011) — the pin is now empty, and init's non-oracle
  //     property is asserted directly as held == free (see the init row below and its dedicated test).
  // init is NOT a shared-404 media leg since D23 §2 (media id is tenant-scoped, migration 0011). A
  // foreign tenant's id is not a cross-tenant reference — it is a FREE id in the caller's own
  // namespace — so init CREATES a row and answers 2xx, which is correct, not a leak. Its non-oracle
  // property is HELD == FREE: init at tenantBMediaId returns the SAME response as init at a never-used
  // id, so the caller learns nothing about tenant B. That is a DIRECT indistinguishability assertion
  // (stronger than the old fixed-404 expectation), carried by the dedicated test named below. Keeping
  // it in the generic `denied` walk would (a) misread the correct 2xx as a leak and (b) leave a
  // side-effect row that contaminates the reader legs below — which is exactly what pinned it before.
  'POST /v1/media/:id/init': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'SEC-TENANT-04 media init at a foreign id is a local create indistinguishable from a fresh id',
    },
    // unassignedStore is unchanged: tenantAStore2MediaId is a REAL row in THIS tenant owned by
    // another device, so the uploader-binding check answers 404 — a genuine existing-row denial, not
    // the cross-tenant oracle. Still a `denied` MEDIA_NOT_FOUND leg.
    unassignedStore: { kind: 'denied', verdict: MEDIA_NOT_FOUND, rule: RULE_MEDIA_EXCEPTION },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/media/${ctx.tenantAStore2MediaId}/init`,
      init: { method: 'POST', headers: deviceHeaders(ctx), body: mediaInitBody(ctx) },
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', (ctx) => `/v1/media/${ctx.tenantBMediaId}/init`),
  },
  'PUT /v1/media/:id/chunks/:index': mediaProbes(
    'PUT',
    '/chunks/0',
    () => new Uint8Array([1, 2, 3]),
  ),
  'GET /v1/media/:id/status': mediaProbes('GET', '/status'),
  'POST /v1/media/:id/complete': mediaProbes('POST', '/complete', () => '{}'),
  // Marks under the bearer device's own id and says the same for any media id, held or not, so it
  // tells nothing of another device's item (integration/chat.test.ts).
  'POST /v1/media/:id/given-up': {
    crossTenant: {
      kind: 'dedicated',
      assertion:
        'media given-up: every id, foreign or unknown, is answered alike, and only the bearer device’s own messages say it',
    },
    unassignedStore: { kind: 'dedicated', assertion: 'same leg: bound to the bearer device' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', (ctx) => `/v1/media/${ctx.tenantBMediaId}/given-up`),
  },
  'GET /v1/media/:id': mediaProbes('GET', ''),

  // ── push (the §2.2 documented exception 2) ────────────────────────────────────────────────────
  //
  // The exception is on the TOKEN VALUE (held → 403 vs fresh → 200, D22 §2) — not on the device id
  // probed below, which answers a foreign device and a nonexistent one identically. Both halves are
  // asserted: this row by the cross-tenant walk + its nonexistent-id control, the token pair by
  // `DOCUMENTED_EXISTENCE_EXCEPTIONS` below.
  'POST /v1/push/tokens': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/push/tokens',
      init: {
        method: 'POST',
        headers: deviceHeaders(ctx),
        body: JSON.stringify({
          deviceId: ctx.tenantBDeviceId,
          expoPushToken: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]',
        }),
      },
      foreignId: ctx.tenantBDeviceId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the token binds to the AUTHENTICATED device (api/04-push §2); the body carries no store id',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/push/tokens'),
  },
  // A browser's Web Push subscription (push/web-push.ts): always the bearer device's own.
  'GET /v1/push/web-key': {
    crossTenant: { kind: 'absent', reason: 'the server’s public key; no id is read' },
    unassignedStore: { kind: 'absent', reason: 'same — no store parameter exists on this route' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/push/web-key'),
  },
  'PUT /v1/push/web-subscription': {
    crossTenant: {
      kind: 'absent',
      reason: 'binds to the bearer device; the body carries only the browser’s endpoint and keys',
    },
    unassignedStore: { kind: 'absent', reason: 'same — no store parameter exists on this route' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('PUT', () => '/v1/push/web-subscription'),
  },
  'DELETE /v1/push/web-subscription': {
    crossTenant: { kind: 'absent', reason: 'removes the bearer device’s own subscription' },
    unassignedStore: { kind: 'absent', reason: 'same — no store parameter exists on this route' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('DELETE', () => '/v1/push/web-subscription'),
  },

  // ── phone handoff ─────────────────────────────────────────────────────────────────────────────
  'POST /v1/handoff': {
    crossTenant: {
      kind: 'absent',
      reason: 'a new pairing binds to the bearer device; the body carries no id',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the scope is the bearer device’s' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/handoff'),
  },
  'POST /v1/handoff/:id/ask': handoffProbes(
    'POST',
    '/ask',
    JSON.stringify({ kind: 'photo', title: 'Depan' }),
  ),
  'POST /v1/handoff/:id/withdraw': handoffProbes('POST', '/withdraw', JSON.stringify({ seq: 1 })),
  'GET /v1/handoff/:id/events': handoffProbes('GET', '/events?after=0'),
  'GET /v1/handoff/:id/clip/:seq': handoffProbes('GET', '/clip/1'),
  'DELETE /v1/handoff/:id': handoffProbes('DELETE', ''),
  'GET /h/:key': PHONE_PAGE,
  'GET /h/:key/next': PHONE_PAGE,
  'POST /h/:key/send': PHONE_PAGE,

  // ── customer status page ──────────────────────────────────────────────────────────────────────
  'GET /v1/public/status/:code': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: the random link code names one servisan in one tenant, and only its customer view comes back (apps/server public-status.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: the customer has no account, so the link code printed on their slip is the credential',
    },
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/public/status/0000000000'),
  },
  'POST /v1/public/status/:code/prices/:lineId': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: the link code names one servisan in one tenant, and the line id is looked up only on that servisan (apps/server public-status.test.ts, a line of another servisan)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: the customer answers a price rise from the link on their slip, and the code is the credential',
    },
    unauthenticatedRequest: unauthLeg(
      'POST',
      () => '/v1/public/status/0000000000/prices/00000000-0000-7000-8000-000000000000',
    ),
  },
  // ── reseller order page ───────────────────────────────────────────────────────────────────────
  'GET /v1/public/order/:code': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: the random link code names one customer in one store of one tenant, and only that customer’s offer comes back (apps/server public-order.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: the reseller has no account, so the code of the link the store sent them is the credential',
    },
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/public/order/000000000000'),
  },
  'POST /v1/public/order/:code/orders': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: the code names one customer, and the items ordered are priced and stocked only in that customer’s store (apps/server public-order.test.ts, an item never offered)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: the reseller orders from the link the store sent them, and the code is the credential',
    },
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/public/order/000000000000/orders'),
  },
  'POST /v1/public/order/:code/quotes/:quoteId/agree': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: the quote id is looked up only among the link customer’s own quotes in their store (apps/server public-order.test.ts, another customer’s quote)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: the reseller agrees from the link the store sent them, and the code is the credential',
    },
    unauthenticatedRequest: unauthLeg(
      'POST',
      () => '/v1/public/order/000000000000/quotes/00000000-0000-7000-8000-000000000000/agree',
    ),
  },
  // ── store booking page ────────────────────────────────────────────────────────────────────────
  'GET /v1/public/booking/:code': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: the code names one store, and only its name, address and phone come back (apps/server public-booking.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason: 'bearer-exempt by design: customers have no account, and the store shares the page',
    },
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/public/booking/000000000000'),
  },
  'POST /v1/public/booking/:code/requests': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: a request is recorded only in the store the code names, and nothing already recorded comes back (apps/server public-booking.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: anyone with the page may ask, and the store answers each request',
    },
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/public/booking/000000000000/requests'),
  },
  // ── servisan staff did not record ─────────────────────────────────────────────────────────────
  'GET /v1/missed-repairs': {
    // Read and answered as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/missed-repairs',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the page is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/missed-repairs'),
  },
  'GET /v1/missed-repairs/:id/photo': {
    // Read and answered as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/missed-repairs/00000000-0000-7000-8000-000000000001/photo',
      init: {
        method: 'GET',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the page is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/missed-repairs/00000000-0000-7000-8000-000000000001/photo',
    ),
  },
  'POST /v1/missed-repairs/:id/decision': {
    // Read and answered as the acting person; another business's person is not one of this device's.
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/missed-repairs/00000000-0000-7000-8000-000000000001/decision',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantBUserId),
        body: JSON.stringify({ verdict: 'true' }),
      },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the page is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      () => '/v1/missed-repairs/00000000-0000-7000-8000-000000000001/decision',
    ),
  },
  'POST /v1/missed-repairs/stores/:storeId/link': {
    // Another business's store is refused like one that exists nowhere.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/missed-repairs/stores/${ctx.tenantBStoreId}/link`,
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ replace: false }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'the sign is the main owner’s alone, who belongs to every store',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/v1/missed-repairs/stores/${ctx.tenantBStoreId}/link`,
    ),
  },
  // ── a customer without a slip ─────────────────────────────────────────────────────────────────
  'GET /v1/public/report/:code': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: the code names one store, and only its name and address come back (apps/server missed-repairs.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: customers have no account, and the store’s sign shows the page',
    },
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/public/report/000000000000'),
  },
  'POST /v1/public/report/:code': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant-scoped id: a report is kept only for the store the code names, and nothing recorded comes back (apps/server missed-repairs.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the code carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason: 'bearer-exempt by design: anyone who stands at the sign may report',
    },
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/public/report/000000000000'),
  },
  'GET /v1/public/health': {
    crossTenant: {
      kind: 'absent',
      reason: 'reads nothing: it answers "ok" once the server listens',
    },
    unassignedStore: { kind: 'absent', reason: 'same — no data, no store' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: uptime checks and the deploy script call it without a device',
    },
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/public/health'),
  },
  // ── app updates ───────────────────────────────────────────────────────────────────────────────
  'GET /updates/manifest': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no tenant data: every phone of a build gets the same signed manifest from the public release repo (docs/app-updates.md)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the answer carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: expo-updates sends no credentials, and phones trust the update by its signature, not the channel',
    },
    unauthenticatedRequest: unauthLeg('GET', () => '/updates/manifest'),
  },
  // ── Automatic WhatsApp ────────────────────────────────────────────────────────────────────────
  'GET /v1/whatsapp/automatic': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/whatsapp/automatic?storeId=${ctx.tenantBStoreId}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/whatsapp/automatic?storeId=${ctx.tenantAStore2Id}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantAStore2Id,
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/whatsapp/automatic?storeId=01920000-0000-7000-8000-000000000001',
    ),
  },
  'GET /v1/whatsapp/replies': {
    crossTenant: { kind: 'denied', verdict: NOT_FOUND, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/whatsapp/replies?ticketId=${ctx.tenantBTicketId}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBTicketId,
    }),
    unassignedStore: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_UNASSIGNED_STORE },
    unassignedStoreRequest: (ctx) => ({
      path: `/v1/whatsapp/replies?ticketId=${ctx.tenantAStore2TicketId}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantAStore2TicketId,
    }),
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      () => '/v1/whatsapp/replies?ticketId=01920000-0000-7000-8000-000000000001',
    ),
  },
  'GET /v1/whatsapp/number': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/whatsapp/number?storeId=${ctx.tenantBStoreId}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the main owner alone may, who is in every store; a shared device reaches only its own store (apps/server whatsapp-linking.test.ts)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/v1/whatsapp/number?storeId=${ctx.tenantBStoreId}`,
    ),
  },
  'POST /v1/whatsapp/number': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/whatsapp/number',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          storeId: ctx.tenantBStoreId,
          phoneNumber: '081234567890',
          personal: false,
        }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the main owner alone may, who is in every store; a shared device reaches only its own store (apps/server whatsapp-linking.test.ts)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/whatsapp/number'),
  },
  'PUT /v1/whatsapp/number/:id/key': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/whatsapp/number/${ctx.tenantBStoreId}/key`,
      init: {
        method: 'PUT',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({ apiKey: 'dh_live_probe_never_sent' }),
      },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the main owner alone may, who is in every store; a shared device reaches only its own store (apps/server whatsapp-linking.test.ts)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'PUT',
      (ctx) => `/v1/whatsapp/number/${ctx.tenantBStoreId}/key`,
    ),
  },
  'DELETE /v1/whatsapp/number/:id': {
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/whatsapp/number/${ctx.tenantBStoreId}?storeId=${ctx.tenantBStoreId}`,
      init: { method: 'DELETE', headers: actingHeaders(ctx, ctx.tenantAUserId) },
      foreignId: ctx.tenantBStoreId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the main owner alone may, who is in every store; a shared device reaches only its own store (apps/server whatsapp-linking.test.ts)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'DELETE',
      (ctx) => `/v1/whatsapp/number/${ctx.tenantBStoreId}?storeId=${ctx.tenantBStoreId}`,
    ),
  },
  // ── QRIS through Xendit ───────────────────────────────────────────────────────────────────────
  'GET /v1/money/qris/accounts': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/money/qris/accounts',
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason: 'no scope parameter: the list is the accounts the bearer device’s store can use',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/money/qris/accounts'),
  },
  'PUT /v1/money/qris/accounts/:accountId': qrisProbes(
    'PUT',
    (id) => `/v1/money/qris/accounts/${id}`,
    QRIS_ACCOUNT,
    JSON.stringify({ secretKey: 'xnd_development_probe_never_sent' }),
  ),
  'DELETE /v1/money/qris/accounts/:accountId': qrisProbes(
    'DELETE',
    (id) => `/v1/money/qris/accounts/${id}`,
    QRIS_ACCOUNT,
  ),
  'POST /v1/money/qris/charges': {
    // The counter's permission in the bearer device's store comes first, so a foreign account or
    // servisan reads exactly like an unknown one.
    crossTenant: { kind: 'denied', verdict: PERMISSION_DENIED, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: '/v1/money/qris/charges',
      init: {
        method: 'POST',
        headers: actingHeaders(ctx, ctx.tenantAUserId),
        body: JSON.stringify({
          id: ctx.nonexistentId,
          accountId: ctx.tenantBQrisAccountId,
          document: { kind: 'repair.ticket', id: ctx.nonexistentId, label: 'K-1' },
          amount: 15_000,
        }),
      },
      foreignId: ctx.tenantBQrisAccountId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the store is the bearer device’s; another store’s account or servisan fails the payment rule (CHANGE_REFUSED, apps/server qris.test.ts)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('POST', () => '/v1/money/qris/charges'),
  },
  'GET /v1/money/qris/charges': {
    crossTenant: { kind: 'denied', verdict: ACTING_USER_INVALID, rule: RULE_CROSS_TENANT },
    crossTenantRequest: (ctx) => ({
      path: `/v1/money/qris/charges?documentId=${ctx.tenantBQrisChargeId}`,
      init: { method: 'GET', headers: actingHeaders(ctx, ctx.tenantBUserId) },
      foreignId: ctx.tenantBUserId,
    }),
    unassignedStore: {
      kind: 'absent',
      reason:
        'the list is the bill’s QRs in the bearer device’s store only; another store’s never come back (apps/server qris.test.ts)',
    },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/v1/money/qris/charges?documentId=${ctx.tenantBQrisChargeId}`,
    ),
  },
  'GET /v1/money/qris/charges/:id': qrisProbes(
    'GET',
    (id) => `/v1/money/qris/charges/${id}`,
    QRIS_CHARGE,
  ),
  'POST /v1/money/qris/charges/:id/cancel': qrisProbes(
    'POST',
    (id) => `/v1/money/qris/charges/${id}/cancel`,
    QRIS_CHARGE,
  ),
  'POST /v1/money/qris/charges/:id/simulate': qrisProbes(
    'POST',
    (id) => `/v1/money/qris/charges/${id}/simulate`,
    QRIS_CHARGE,
  ),
  'POST /xendit/qr/:tenantId': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no bearer: the callback token of the QR it names is checked against that tenant’s own row, and a wrong one is one bare 401 (apps/server qris.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — Xendit carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: Xendit has no device token, so the callback token is its only credential',
    },
    unauthenticatedRequest: unauthLeg('POST', (ctx) => `/xendit/qr/${ctx.tenantBTenantId}`),
  },
  'GET /whatsapp/:tenantId/:connectionId/:secret': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no bearer: it answers only the challenge it was sent, and only when the path ends in the named number’s own secret (apps/server whatsapp-incoming.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — WhatsApp carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: WhatsApp has no device token, so the secret address is its only credential',
    },
    unauthenticatedRequest: unauthLeg(
      'GET',
      (ctx) => `/whatsapp/${ctx.tenantBTenantId}/${ctx.tenantBTenantId}/x`,
    ),
  },
  'POST /whatsapp/:tenantId/:connectionId/:secret': {
    crossTenant: {
      kind: 'absent',
      reason:
        'no bearer: the path ends in the named number’s own secret, read from that tenant’s own row, and any other ending is one bare 401 (apps/server whatsapp-incoming.test.ts)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — WhatsApp carries no store scope' },
    unauthenticated: {
      kind: 'absent',
      reason:
        'bearer-exempt by design: WhatsApp has no device token, so the secret address is its only credential',
    },
    unauthenticatedRequest: unauthLeg(
      'POST',
      (ctx) => `/whatsapp/${ctx.tenantBTenantId}/${ctx.tenantBTenantId}/x`,
    ),
  },

  // ── realtime ──────────────────────────────────────────────────────────────────────────────────
  'GET /v1/realtime': {
    crossTenant: {
      kind: 'absent',
      reason:
        'the socket is scoped to the bearer device; no client-supplied id addresses another tenant (poke fan-out scope is SEC-RT-04)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the scope is the bearer device’s' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/realtime'),
  },
  'GET /v1/realtime/sse': {
    crossTenant: {
      kind: 'absent',
      reason: 'the SSE stream is scoped to the bearer device (SEC-RT-01/04)',
    },
    unassignedStore: { kind: 'absent', reason: 'same — the scope is the bearer device’s' },
    unauthenticated: UNAUTH_DENIED,
    unauthenticatedRequest: unauthLeg('GET', () => '/v1/realtime/sse'),
  },
};

/**
 * security-guide §2.2's documented existence exceptions — the two endpoints allowed to answer in a
 * way that confirms existence, each with the legs that PROVE the documented behaviour.
 *
 * This is an allowlist of what is DOCUMENTED, not an exemption from any check: the nonexistent-id
 * control (`nonexistentControlOf`) runs over every endpoint with no exemptions, and both endpoints
 * below pass it — neither distinguishes on the id it is addressed by. What §2.2 excepts is narrower
 * and is exactly what the legs here assert.
 *
 */
export const DOCUMENTED_EXISTENCE_EXCEPTIONS: Readonly<Record<EndpointKey, ExistenceException>> = {
  // Exception 1 — a blind fetch by resource id must not become an existence oracle, so every
  // out-of-scope id (cross-tenant, unassigned store, another device's in-flight upload) is the SAME
  // `404` as an id that exists nowhere. This is SEC-MEDIA-03's `404` on every leg.
  'GET /v1/media/:id': {
    rationale:
      'id-keyed resource probes: every out-of-scope or nonexistent media id is one indistinguishable 404 (api/03-media §2)',
    indistinguishable: true,
    legs: (ctx) =>
      (
        [
          ['cross-tenant', ctx.tenantBMediaId],
          ['unassigned-store', ctx.tenantAStore2MediaId],
          ['other-device in-flight', ctx.tenantAOtherDeviceMediaId],
          ['nonexistent', ctx.nonexistentId],
        ] as const
      ).map(([leg, id]) => ({
        leg,
        request: {
          path: `/v1/media/${id}`,
          init: { method: 'GET', headers: { Authorization: ctx.tenantAAuth } },
        },
        status: 404,
        code: 'MEDIA_NOT_FOUND',
      })),
  },
  // Exception 2 — an Expo token already held by ANOTHER tenant's device fails closed at 403 (RLS
  // hides the row, so ownership cannot transfer: task 118), while a token nobody holds registers at
  // 200. Allowed by D22 §2 and bounded by the 30/day per-device probe budget charged before the
  // collision path (`apps/server/src/routes/push.ts:43-50` vs `:100`) — NOT by the token's entropy,
  // which Expo does not publish and which §2.2 exception 2 refutes at length. The `rationale` below
  // is printed as the assertion message when this leg fails, i.e. exactly when someone is triaging
  // a live tenant-isolation regression: it must not hand them a premise the spec disowns.
  'POST /v1/push/tokens': {
    rationale:
      'push-token registration: a token held by another tenant is 403, a fresh one 200 (D22 §2; justified by the 30/day probe budget, NOT by token entropy)',
    indistinguishable: false,
    legs: (ctx) => {
      const register = (expoPushToken: string): ProbeRequest => ({
        path: '/v1/push/tokens',
        init: {
          method: 'POST',
          headers: deviceHeaders(ctx),
          body: JSON.stringify({ deviceId: ctx.tenantADeviceId, expoPushToken }),
        },
      });
      return [
        {
          leg: 'held by another tenant',
          request: register(ctx.tenantBHeldPushToken),
          status: 403,
          code: 'PERMISSION_DENIED',
        },
        {
          leg: 'fresh',
          request: register('ExponentPushToken[sec-tenant-04-fresh-000]'),
          status: 200,
          code: null,
        },
      ];
    },
  },
};

/**
 * Every `ALL`-method entry Hono records for the composed app — the four global middlewares, the
 * login-only per-IP limiter, and the three `/v1/*` steps (api/00 §13). Asserted as an exact
 * multiset: a new middleware, or an `app.all()` endpoint smuggled past `enumerateEndpoints`'s
 * `ALL` filter, fails here until it is classified.
 */
export const EXPECTED_MIDDLEWARE_MOUNTS: readonly string[] = [
  '/*', // requestId (§13 step 1)
  '/*', // serverTime (§13 step 2)
  '/*', // accessLog (§13 step 3)
  '/*', // compress, realtime/media-excluded (§13 step 4)
  '/v1/*', // bearerAuth (§13 step 6)
  '/v1/*', // per-device rate limit (§13 step 7)
  '/v1/*', // wire cap + gzip decompression (§13 steps 8–9)
  '/v1/auth/claim', // per-IP pre-auth limit, its own bucket (§13 step 5)
  '/v1/auth/claim/withdraw', // the same bucket
  '/v1/auth/login', // per-IP pre-auth limit (§13 step 5)
];
