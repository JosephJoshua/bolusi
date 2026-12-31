// Limits on owners' money decisions (authz/limits.ts): how far a limited role may use a permission,
// decided once for the device and the server. Every "not allowed" case carries a control that
// allows with the single trigger removed, so a denial is never for the wrong reason.
import { describe, expect, test } from 'vitest';

import {
  allowanceCovers,
  assemblePermissionRegistry,
  evaluateAllowance,
  parseLimitAmounts,
  roomOfAllowance,
  type DirectoryRole,
  type LimitAmounts,
  type PermissionQuery,
  type RecordUse,
} from '../../src/index.js';
import { snapshot, STORE_A, STORE_B, TENANT } from './_fixtures.js';

const registry = assemblePermissionRegistry([
  {
    id: 'shop',
    permissions: {
      'shop.discount': {
        scope: 'store',
        isDangerous: true,
        description: 'Can lower a price.',
        limit: 'priceDrop',
        decision: true,
      },
      'shop.refund': {
        scope: 'store',
        isDangerous: true,
        description: 'Can give money back.',
        limit: 'refund',
        decision: true,
      },
      'shop.advance': {
        scope: 'store',
        isDangerous: true,
        description: 'Can lend staff money.',
        limit: 'ownersOnly',
        decision: true,
      },
      'shop.read': { scope: 'store', isDangerous: false, description: 'Can read.' },
    },
  },
]);

const MANAGER = 'u-manager';
const OWNER = 'u-owner';
const ROLE_MANAGER = 'r-manager';
const ROLE_SENIOR = 'r-senior';
const ROLE_OWNER = 'r-owner';

function limited(
  permissionIds: readonly string[],
  limits: Readonly<Record<string, Partial<LimitAmounts>>>,
): DirectoryRole {
  return {
    scopeType: 'store',
    permissionIdsJson: JSON.stringify(permissionIds),
    limits: new Map(
      Object.entries(limits).map(([store, amounts]) => [store, parseLimitAmounts(amounts)]),
    ),
  };
}

const free = (permissionIds: readonly string[], scopeType: 'tenant' | 'store' = 'store') => ({
  scopeType,
  permissionIdsJson: JSON.stringify(permissionIds),
});

function query(overrides: Partial<PermissionQuery> = {}): PermissionQuery {
  return {
    userId: MANAGER,
    tenantId: TENANT,
    storeId: STORE_A,
    permissionId: 'shop.discount',
    ...overrides,
  };
}

function directory(roles: Record<string, DirectoryRole>, grants: Record<string, string[]>) {
  return snapshot({
    users: { [MANAGER]: { status: 'active' }, [OWNER]: { status: 'active' } },
    roles,
    grants: Object.fromEntries(
      Object.entries(grants).map(([user, roleIds]) => [
        user,
        roleIds.map((roleId) =>
          roleId === ROLE_OWNER ? { roleId, storeId: null } : { roleId, storeId: STORE_A },
        ),
      ]),
    ),
  });
}

/** Discounts up to `amount`, per record and per day alike. */
const upTo = (amount: number) => ({
  allowed: true as const,
  limit: { perRecord: amount, perDay: amount, use: 'priceDrop' as const },
});

describe('evaluateAllowance', () => {
  test('a limited role goes as far as its store set, whatever it uses it for', () => {
    const snap = directory(
      {
        [ROLE_MANAGER]: limited(['shop.discount', 'shop.refund'], {
          [STORE_A]: { perRecord: 50_000, perDay: 120_000 },
        }),
      },
      { [MANAGER]: [ROLE_MANAGER] },
    );
    const amounts = { perRecord: 50_000, perDay: 120_000 };
    expect(evaluateAllowance(registry, snap, query())).toStrictEqual({
      allowed: true,
      limit: { ...amounts, use: 'priceDrop' },
    });
    expect(evaluateAllowance(registry, snap, query({ permissionId: 'shop.refund' }))).toStrictEqual(
      { allowed: true, limit: { ...amounts, use: 'refund' } },
    );
  });

  test('a store that set nothing gives a limited role Rp 0, never "no limit"', () => {
    const snap = directory(
      {
        [ROLE_MANAGER]: limited(['shop.discount'], {
          [STORE_B]: { perRecord: 90_000, perDay: 90_000 },
        }),
      },
      { [MANAGER]: [ROLE_MANAGER] },
    );
    expect(evaluateAllowance(registry, snap, query())).toStrictEqual(upTo(0));
  });

  test('a role free of limits, or a permission with no limit kind, has no limit', () => {
    const snap = directory(
      { [ROLE_OWNER]: free(['shop.discount', 'shop.read'], 'tenant') },
      { [OWNER]: [ROLE_OWNER] },
    );
    expect(evaluateAllowance(registry, snap, query({ userId: OWNER }))).toStrictEqual({
      allowed: true,
      limit: null,
    });
    const manager = directory(
      { [ROLE_MANAGER]: limited(['shop.read'], {}) },
      { [MANAGER]: [ROLE_MANAGER] },
    );
    expect(
      evaluateAllowance(registry, manager, query({ permissionId: 'shop.read' })),
    ).toStrictEqual({ allowed: true, limit: null });
  });

  test('what only owners allow is Rp 0 for a limited role, whatever its amounts', () => {
    const snap = directory(
      {
        [ROLE_MANAGER]: limited(['shop.advance'], {
          [STORE_A]: { perRecord: 50_000, perDay: 120_000 },
        }),
        [ROLE_OWNER]: free(['shop.advance'], 'tenant'),
      },
      { [MANAGER]: [ROLE_MANAGER], [OWNER]: [ROLE_OWNER] },
    );
    const asked = query({ permissionId: 'shop.advance' });
    expect(evaluateAllowance(registry, snap, asked)).toStrictEqual({
      allowed: true,
      limit: { perRecord: 0, perDay: 0, use: 'ownersOnly' },
    });
    expect(evaluateAllowance(registry, snap, { ...asked, userId: OWNER })).toStrictEqual({
      allowed: true,
      limit: null,
    });
  });

  test('two roles: the higher limit, and none once a role holding it is free of limits', () => {
    const roles = {
      [ROLE_MANAGER]: limited(['shop.discount'], {
        [STORE_A]: { perRecord: 50_000, perDay: 50_000 },
      }),
      [ROLE_SENIOR]: limited(['shop.discount'], {
        [STORE_A]: { perRecord: 80_000, perDay: 80_000 },
      }),
    };
    expect(
      evaluateAllowance(
        registry,
        directory(roles, { [MANAGER]: [ROLE_MANAGER, ROLE_SENIOR] }),
        query(),
      ),
    ).toStrictEqual(upTo(80_000));
    expect(
      evaluateAllowance(
        registry,
        directory(
          { ...roles, [ROLE_SENIOR]: free(['shop.discount']) },
          { [MANAGER]: [ROLE_MANAGER, ROLE_SENIOR] },
        ),
        query(),
      ),
    ).toStrictEqual({ allowed: true, limit: null });
  });

  test('a role that does not hold the permission adds nothing to the limit', () => {
    const snap = directory(
      {
        [ROLE_MANAGER]: limited(['shop.discount'], {
          [STORE_A]: { perRecord: 10_000, perDay: 10_000 },
        }),
        // Free of limits, but without the discount: must not lift the manager's limit.
        [ROLE_SENIOR]: free(['shop.read']),
      },
      { [MANAGER]: [ROLE_MANAGER, ROLE_SENIOR] },
    );
    expect(evaluateAllowance(registry, snap, query())).toStrictEqual(upTo(10_000));
  });

  test('not holding it, or an inactive user, is not allowed at all', () => {
    const roles = {
      [ROLE_MANAGER]: limited(['shop.discount'], {
        [STORE_A]: { perRecord: 10_000, perDay: 10_000 },
      }),
    };
    expect(
      evaluateAllowance(registry, directory(roles, { [MANAGER]: [ROLE_MANAGER] }), query()).allowed,
    ).toBe(true);
    expect(evaluateAllowance(registry, directory(roles, { [MANAGER]: [] }), query())).toStrictEqual(
      {
        allowed: false,
      },
    );
    const inactive = snapshot({
      users: { [MANAGER]: { status: 'deactivated' } },
      roles,
      grants: { [MANAGER]: [{ roleId: ROLE_MANAGER, storeId: STORE_A }] },
    });
    expect(evaluateAllowance(registry, inactive, query())).toStrictEqual({ allowed: false });
  });

  test('another store’s limit never applies here', () => {
    const roles = {
      [ROLE_MANAGER]: limited(['shop.discount'], {
        [STORE_A]: { perRecord: 5_000, perDay: 5_000 },
        [STORE_B]: { perRecord: 500_000, perDay: 500_000 },
      }),
    };
    expect(
      evaluateAllowance(registry, directory(roles, { [MANAGER]: [ROLE_MANAGER] }), query()),
    ).toStrictEqual(upTo(5_000));
  });
});

describe('allowanceCovers', () => {
  test('within, at and over the limit; nothing to cover needs only the permission', () => {
    const allowance = upTo(50_000);
    expect(allowanceCovers(allowance, 49_999)).toBe(true);
    expect(allowanceCovers(allowance, 50_000)).toBe(true);
    expect(allowanceCovers(allowance, 50_001)).toBe(false);
    expect(allowanceCovers(upTo(0), 0)).toBe(true);
    expect(allowanceCovers(upTo(0), 1)).toBe(false);
    expect(allowanceCovers({ allowed: true, limit: null }, 10 ** 12)).toBe(true);
    expect(allowanceCovers({ allowed: false }, 0)).toBe(false);
  });
});

describe('roomOfAllowance', () => {
  const allowance = {
    allowed: true as const,
    limit: { perRecord: 50_000, perDay: 120_000, use: 'priceDrop' as const },
  };
  const used = (record: string, amount: number, use: RecordUse['use'] = 'priceDrop') => ({
    record,
    use,
    amount,
  });

  test('the amount per record, until less than that is left of the day', () => {
    expect(roomOfAllowance(allowance, [], 't-1')).toStrictEqual({
      amount: 50_000,
      byDay: false,
      perRecord: 50_000,
    });
    expect(roomOfAllowance(allowance, [used('t-2', 70_000)], 't-1')).toStrictEqual({
      amount: 50_000,
      byDay: false,
      perRecord: 50_000,
    });
    expect(roomOfAllowance(allowance, [used('t-2', 70_001)], 't-1')).toStrictEqual({
      amount: 49_999,
      byDay: true,
      perRecord: 50_000,
    });
  });

  test('every use counts beside the others, a refund with a discount', () => {
    const today = [
      used('t-2', 50_000),
      used('t-2', 40_000, 'refund'),
      used('s-9', 20_000, 'credit'),
    ];
    expect(roomOfAllowance(allowance, today, 't-1')).toStrictEqual({
      amount: 10_000,
      byDay: true,
      perRecord: 50_000,
    });
    expect(roomOfAllowance(allowance, [...today, used('t-3', 50_000)], 't-1')).toStrictEqual({
      amount: 0,
      byDay: true,
      perRecord: 50_000,
    });
  });

  test('a record weighed again counts once, at its highest amount', () => {
    const twice = [used('t-2', 80_000), used('t-2', 100_000)];
    expect(roomOfAllowance(allowance, twice, 't-1')).toStrictEqual({
      amount: 20_000,
      byDay: true,
      perRecord: 50_000,
    });
    // The record itself: the amount judged holds what was taken off it before.
    expect(roomOfAllowance(allowance, twice, 't-2')).toStrictEqual({
      amount: 50_000,
      byDay: false,
      perRecord: 50_000,
    });
    // Its refund is another use, beside the discount.
    expect(roomOfAllowance(allowance, [used('t-2', 100_000, 'refund')], 't-2')).toStrictEqual({
      amount: 20_000,
      byDay: true,
      perRecord: 50_000,
    });
  });

  test('no limit leaves any amount; not holding it leaves none', () => {
    const today = [used('t-2', 10 ** 9)];
    expect(roomOfAllowance({ allowed: true, limit: null }, today, 't-1')).toBeNull();
    expect(roomOfAllowance({ allowed: false }, [], 't-1')).toStrictEqual({
      amount: 0,
      byDay: false,
      perRecord: 0,
    });
  });
});

describe('parseLimitAmounts', () => {
  test('keeps whole positive amounts of known kinds; anything else is Rp 0', () => {
    expect(parseLimitAmounts({ perRecord: 1_000, perDay: -5, other: 9 })).toStrictEqual({
      perRecord: 1_000,
      perDay: 0,
    });
    expect(parseLimitAmounts({ perRecord: 1.5, perDay: 7 })).toStrictEqual({
      perRecord: 0,
      perDay: 7,
    });
    expect(parseLimitAmounts('garbage')).toStrictEqual({ perRecord: 0, perDay: 0 });
  });
});
