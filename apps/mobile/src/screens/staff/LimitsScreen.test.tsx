// "Batas wewenang": the store owner sets a limited role's amounts. Mounts the real screen over fake
// server calls to prove the right role and amounts are sent, that an empty field is never sent as
// Rp 0, that offline never looks like success, and that nobody is offered their own role's limits.
import {
  StaffAdminError,
  type LimitAmounts,
  type StaffDirectory,
  type StaffMember,
  type StaffRole,
} from '@bolusi/core';
import { formatMoney, t } from '@bolusi/i18n';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import { registerMoneyCatalog, tm } from '@bolusi/modules/money/screens';
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import { moneyRuntimeOf } from '@bolusi/modules/repair/screens';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { fire, render, textsIn } from '../../../../../packages/ui/test/render.js';

import { ensureRepairCatalog } from '../../../test/repair-support.js';

import { LimitsScreen, type LimitsScreenProps } from './LimitsScreen.js';

const MANAGER: StaffRole = {
  id: 'r-manager',
  key: 'manager',
  custom: false,
  permissionIds: [],
  ownerRole: false,
  limits: { perRecord: 50_000, perDay: 200_000 },
};
const ROLES: StaffRole[] = [
  {
    id: 'r-cashier',
    key: 'cashier',
    custom: false,
    permissionIds: [],
    ownerRole: false,
    limits: null,
  },
  MANAGER,
  {
    id: 'r-store',
    key: 'store_owner',
    custom: false,
    permissionIds: [],
    ownerRole: true,
    limits: null,
  },
];

function person(id: string, roleIds: string[]): StaffMember {
  return {
    id,
    name: id,
    active: true,
    roleKeys: [],
    roleIds,
    owner: roleIds.includes('r-store'),
    hasPin: true,
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function setup(
  over: Partial<LimitsScreenProps> = {},
  roles: StaffRole[] = ROLES,
  /** What another owner set meanwhile, read back with this one's save. */
  theirs: Partial<LimitAmounts> = {},
) {
  let directory: StaffDirectory = { roles, members: [person('u-me', ['r-store'])] };
  const props: LimitsScreenProps = {
    actor: { userId: 'u-me', tenantAdmin: false },
    money: null,
    load: vi.fn(() => Promise.resolve(directory)),
    onSave: vi.fn((roleId, limits) => {
      directory = {
        ...directory,
        roles: directory.roles.map((role) =>
          role.id === roleId && role.limits !== null
            ? { ...role, limits: { ...limits, ...theirs } }
            : role,
        ),
      };
      return Promise.resolve();
    }),
    onClose: vi.fn(),
    ...over,
  };
  const screen = render(<LimitsScreen {...props} />);
  return {
    screen,
    props,
    press: (testID: string) => fire(screen.get(testID), 'onPress'),
    type: (testID: string, text: string) => fire(screen.get(testID), 'onChangeText', text),
  };
}

describe('a limited role', () => {
  test('opens its form with the saved amounts and sends what was typed', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press('limits-role-manager');
    expect(screen.query('limits-form-manager')).not.toBeNull();
    type('limits-perRecord.field', 'Rp 25.000');
    press('limits-save');
    await flush();
    expect(props.onSave).toHaveBeenCalledWith('r-manager', {
      perRecord: 25_000,
      perDay: 200_000,
    });
    expect(textsIn(screen.get('limits-notice')).join(' ')).toContain(
      t('auth.limits.saved', { role: t('role.manager.name') }),
    );
  });

  test('what another owner set meanwhile shows after a save, and the next save keeps it', async () => {
    const { screen, props, press, type } = setup({}, ROLES, { perDay: 300_000 });
    await flush();
    press('limits-role-manager');
    type('limits-perRecord.field', '25000');
    press('limits-save');
    await flush();
    press('limits-role-manager');
    expect(String(screen.get('limits-perDay.field').props['value'])).toContain('300.000');
    type('limits-perRecord.field', '30000');
    press('limits-save');
    await flush();
    expect(props.onSave).toHaveBeenLastCalledWith('r-manager', {
      perRecord: 30_000,
      perDay: 300_000,
    });
  });

  test('a day below one servisan is said under its field, and sends nothing', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press('limits-role-manager');
    type('limits-perDay.field', '49999');
    press('limits-save');
    await flush();
    expect(props.onSave).not.toHaveBeenCalled();
    expect(textsIn(screen.get('limits-form-manager')).join(' ')).toContain(
      t('auth.limits.dayBelowRecord', { amount: formatMoney(50_000) }),
    );
  });

  test('an emptied field is not Rp 0: it says so and sends nothing', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press('limits-role-manager');
    type('limits-perDay.field', '');
    press('limits-save');
    await flush();
    expect(props.onSave).not.toHaveBeenCalled();
    expect(textsIn(screen.get('limits-form-manager')).join(' ')).toContain(
      t('auth.limits.missing'),
    );
  });

  test('offline: says so and keeps what was typed', async () => {
    const onSave = vi.fn(() => Promise.reject(new StaffAdminError('offline')));
    const { screen, press, type } = setup({ onSave });
    await flush();
    press('limits-role-manager');
    type('limits-perRecord.field', '75000');
    press('limits-save');
    await flush();
    expect(textsIn(screen.get('limits-failure')).join(' ')).toContain(
      t('auth.limits.failure.offline'),
    );
    expect(screen.query('limits-notice')).toBeNull();
    press('limits-save');
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('leaving with changes asks first', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press('limits-role-manager');
    type('limits-perRecord.field', '1');
    fire(screen.get('staff-screen.back'), 'onPress');
    expect(screen.query('limits-discard')).not.toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe('what one person may spend on costs in a day', () => {
  const owner = () => {
    ensureRepairCatalog();
    registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
    const repair = demoRepairRuntime('owner');
    return { repair, money: moneyRuntimeOf(repair, () => null) };
  };

  test('is set from its own row, also without internet', async () => {
    const { money } = owner();
    const { screen, press, type } = setup({
      money,
      load: () => Promise.reject(new StaffAdminError('offline')),
    });
    await flush();
    expect(textsIn(screen.get('limits-costs')).join(' ')).toContain('Rp\u00a0500.000');
    press('limits-costs');
    await flush();
    // An emptied field is not Rp 0.
    type('money.costLimit.amount.field', '');
    press('money.costLimit.primary');
    await flush();
    expect(textsIn(screen.get('money.costLimit')).join(' ')).toContain(
      tm('money.costLimit.required'),
    );
    type('money.costLimit.amount.field', '250000');
    press('money.costLimit.primary');
    await flush();
    expect(textsIn(screen.get('limits-costs')).join(' ')).toContain('Rp\u00a0250.000');
    expect((await money.query('costLimit', {})).rows).toEqual([{ amount: 250_000 }]);
  });

  test('is not offered to someone who does not manage the store’s money', async () => {
    const { repair, money } = owner();
    repair.actAs('manager');
    const { screen } = setup({ money });
    await flush();
    expect(screen.query('limits-costs')).toBeNull();
  });
});

test('several limited roles: a list first, each with its amounts', async () => {
  const second: StaffRole = { ...MANAGER, id: 'r-m2', key: 'technician' };
  const { screen, press } = setup({}, [...ROLES, second]);
  await flush();
  const list = textsIn(screen.get('limits-list')).join(' | ');
  expect(list).toContain(t('role.manager.name'));
  expect(list).toContain(
    'Per servisan atau penjualan | Rp\u00a050.000 | Per orang per hari | Rp\u00a0200.000',
  );
  press('limits-role-manager');
  expect(screen.query('limits-form-manager')).not.toBeNull();
});

test('nobody is offered their own role’s limits', async () => {
  const { screen } = setup({
    actor: { userId: 'u-me', tenantAdmin: false },
    load: () =>
      Promise.resolve({ roles: ROLES, members: [person('u-me', ['r-store', 'r-manager'])] }),
  });
  await flush();
  expect(screen.query('limits-form-manager')).toBeNull();
  expect(textsIn(screen.get('staff-screen')).join(' ')).toContain(t('auth.limits.empty'));
});
