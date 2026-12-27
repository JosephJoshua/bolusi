// "Karyawan": the owner's staff list, add, edit, deactivate and reactivate. Mounts the real screen over
// fake server calls to prove each step calls the right change for the right person, that a refusal
// (offline above all) never looks like success, and that a store owner is never offered owner powers.
import {
  StaffAdminError,
  WebLoginError,
  type StaffDirectory,
  type StaffMember,
  type StaffRole,
} from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { registerRepairCatalog } from '@bolusi/modules/repair';
import enRepair from '@bolusi/modules/repair/i18n/en.json' with { type: 'json' };
import idRepair from '@bolusi/modules/repair/i18n/id.json' with { type: 'json' };
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';

import { fire, isUnwired, render, textsIn } from '../../../../../packages/ui/test/render.js';

import { StaffScreen, type StaffScreenProps } from './StaffScreen.js';

// What someone still holds is said in the servisan's words, as the app registers them.
registerRepairCatalog({ id: idRepair, en: enRepair });

const ROLES: StaffRole[] = [
  {
    id: 'r-cashier',
    key: 'cashier',
    custom: false,
    permissionIds: [],
    ownerRole: false,
    limits: null,
  },
  {
    id: 'r-tech',
    key: 'technician',
    custom: false,
    permissionIds: [],
    ownerRole: false,
    limits: null,
  },
  {
    id: 'r-store',
    key: 'store_owner',
    custom: false,
    permissionIds: [],
    ownerRole: true,
    limits: null,
  },
];

function person(id: string, name: string, over: Partial<StaffMember> = {}): StaffMember {
  return {
    id,
    name,
    active: true,
    roleKeys: ['cashier'],
    roleIds: ['r-cashier'],
    owner: false,
    hasPin: true,
    ...over,
  };
}

const ME = person('u-me', 'Paulus', {
  roleKeys: ['store_owner'],
  roleIds: ['r-store'],
  owner: true,
});
const BUDI = person('u-budi', 'Budi');
const NOPIN = person('u-nopin', 'Dewi', { hasPin: false });
const PEER = person('u-peer', 'Marta', {
  roleKeys: ['store_owner'],
  roleIds: ['r-store'],
  owner: true,
});
const GONE = person('u-gone', 'Ana', { active: false, hasPin: false });

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function setup(over: Partial<StaffScreenProps> = {}, members = [ME, BUDI, NOPIN, PEER, GONE]) {
  let directory: StaffDirectory = { roles: ROLES, members };
  const props: StaffScreenProps = {
    actor: { userId: ME.id, tenantAdmin: false },
    load: vi.fn(() => Promise.resolve(directory)),
    onCreate: vi.fn((draft) => {
      directory = {
        ...directory,
        members: [...directory.members, person('u-new', draft.name, { hasPin: false })],
      };
      return Promise.resolve({ userId: 'u-new' });
    }),
    onUpdate: vi.fn(() => Promise.resolve()),
    onSetActive: vi.fn(() => Promise.resolve()),
    onMakePin: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  const screen = render(<StaffScreen {...props} />);
  return {
    screen,
    props,
    press: (testID: string) => fire(screen.get(testID), 'onPress'),
    type: (testID: string, text: string) => fire(screen.get(testID), 'onChangeText', text),
  };
}

describe('the list', () => {
  test('active people, then the deactivated under their heading, each with what needs the owner', async () => {
    const { screen } = setup();
    await flush();
    const list = textsIn(screen.get('staff-list')).join(' | ');
    expect(list.indexOf(BUDI.name)).toBeLessThan(list.indexOf(t('auth.staff.inactiveSection')));
    expect(list.indexOf(t('auth.staff.inactiveSection'))).toBeLessThan(list.indexOf(GONE.name));
    expect(screen.query(`staff-you-${ME.id}`)).not.toBeNull();
    expect(screen.query(`staff-nopin-${NOPIN.id}`)).not.toBeNull();
    expect(screen.query(`staff-nopin-${BUDI.id}`)).toBeNull();
    expect(screen.query(`staff-inactive-${GONE.id}`)).not.toBeNull();
  });

  test('with no connection as it opens, it says so rather than a fault to report', async () => {
    const { screen } = setup({
      load: vi.fn(() => Promise.reject(new StaffAdminError('offline'))),
    });
    await flush();
    const texts = textsIn(screen.get('staff-screen')).join(' | ');
    expect(texts).toContain(t('auth.staff.offlineTitle'));
    expect(texts).toContain(t('auth.staff.offlineHint'));
    expect(texts).not.toContain(t('auth.staff.loadFailed'));
  });

  test('a store owner cannot open another owner', async () => {
    const { screen } = setup();
    await flush();
    expect(isUnwired(screen.get(`staff-member-${PEER.id}`))).toBe(true);
    expect(isUnwired(screen.get(`staff-member-${BUDI.id}`))).toBe(false);
  });

  test('someone who works at another store too is only looked at, and the page says who can', async () => {
    const both = person('u-both', 'Rina', {
      elsewhere: { stores: ['Toko Dua'], managers: ['u-two'] },
    });
    const { screen, press } = setup({}, [ME, both]);
    await flush();
    press('staff-member-u-both');
    expect(screen.query('staff-edit-form')).toBeNull();
    expect(textsIn(screen.get('staff-read-only-page'))).toContain(
      t('auth.staff.alsoAt', { name: 'Rina', stores: 'Toko Dua' }),
    );

    // An owner of both stores, and the main owner, change them as anyone else.
    for (const actor of [
      { userId: 'u-two', tenantAdmin: false },
      { userId: ME.id, tenantAdmin: true },
    ]) {
      const theirs = setup({ actor }, [ME, both]);
      await flush();
      theirs.press('staff-member-u-both');
      expect(theirs.screen.query('staff-edit-form')).not.toBeNull();
    }
  });

  test('a main owner can open another owner', async () => {
    const { screen } = setup({ actor: { userId: ME.id, tenantAdmin: true } });
    await flush();
    expect(isUnwired(screen.get(`staff-member-${PEER.id}`))).toBe(false);
  });

  test('an owner changes their own name, and nothing else of theirs', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press(`staff-member-${ME.id}`);
    expect(screen.query('staff-edit-form')).toBeNull();
    type('staff-own-name.field', 'Budi');
    press('staff-own-save');
    expect(textsIn(screen.get('staff-screen')).join(' ')).toContain(
      t('auth.staff.problem.nameTaken'),
    );
    type('staff-own-name.field', ' Paulus Wenda ');
    press('staff-own-save');
    await flush();
    expect(vi.mocked(props.onUpdate).mock.calls).toEqual([[ME.id, { name: 'Paulus Wenda' }]]);
    expect(screen.query('staff-notice')).not.toBeNull();
  });

  test('only the owner here: the empty state, with the add action', async () => {
    const { screen } = setup({}, [ME]);
    await flush();
    expect(textsIn(screen.get('staff-screen')).join(' ')).toContain(t('auth.staff.empty'));
    expect(screen.query('staff-add')).not.toBeNull();
  });
});

describe('adding someone', () => {
  test('says what is missing and sends nothing', async () => {
    const { screen, props, press } = setup();
    await flush();
    press('staff-add');
    press('staff-add-form-save');
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(textsIn(screen.get('staff-add-form')).join(' ')).toContain(
      t('auth.staff.problem.nameMissing'),
    );
  });

  test('refuses a name someone here already has', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press('staff-add');
    type('staff-add-form-name.field', 'budi ');
    press('staff-add-form-role-cashier');
    press('staff-add-form-save');
    expect(props.onCreate).not.toHaveBeenCalled();
    expect(textsIn(screen.get('staff-add-form')).join(' ')).toContain(
      t('auth.staff.problem.nameTaken'),
    );
  });

  test('a store owner is offered cashier and technician only', async () => {
    const { screen, press } = setup();
    await flush();
    press('staff-add');
    expect(screen.query('staff-add-form-role-cashier')).not.toBeNull();
    expect(screen.query('staff-add-form-role-technician')).not.toBeNull();
    expect(screen.query('staff-add-form-role-store_owner')).toBeNull();
  });

  test('adds a cashier-technician, then offers their PIN now', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press('staff-add');
    type('staff-add-form-name.field', '  Rina Wenda ');
    press('staff-add-form-role-cashier');
    press('staff-add-form-role-technician');
    press('staff-add-form-save');
    await flush();

    expect(props.onCreate).toHaveBeenCalledExactlyOnceWith({
      name: 'Rina Wenda',
      roleIds: ['r-cashier', 'r-tech'],
    });
    expect(textsIn(screen.get('staff-added')).join(' ')).toContain(
      t('auth.staff.addedTitle', { name: 'Rina Wenda' }),
    );
    press('staff-added-pin');
    expect(props.onMakePin).toHaveBeenCalledExactlyOnceWith('u-new');
  });

  test('not on this phone yet: says it will come with the next sync, and no PIN offer', async () => {
    const { screen, press, type } = setup({
      // The server took it, but the directory refresh has not brought them here.
      onCreate: vi.fn(() => Promise.resolve({ userId: 'u-elsewhere' })),
    });
    await flush();
    press('staff-add');
    type('staff-add-form-name.field', 'Rina');
    press('staff-add-form-role-cashier');
    press('staff-add-form-save');
    await flush();
    expect(screen.query('staff-added-pin')).toBeNull();
    expect(textsIn(screen.get('staff-added')).join(' ')).toContain(
      t('auth.staff.notYetHere', { name: 'Rina' }),
    );
  });

  test('offline: says so, keeps the form as typed, and a retry sends it', async () => {
    const onCreate = vi
      .fn()
      .mockRejectedValueOnce(new StaffAdminError('offline'))
      .mockResolvedValueOnce({ userId: 'u-x' });
    const { screen, press, type } = setup({ onCreate });
    await flush();
    press('staff-add');
    type('staff-add-form-name.field', 'Rina');
    press('staff-add-form-role-cashier');
    press('staff-add-form-save');
    await flush();

    expect(textsIn(screen.get('staff-add-form-failure')).join(' ')).toContain(
      t('auth.staff.failure.offline'),
    );
    expect(screen.query('staff-added')).toBeNull();
    expect(screen.get('staff-add-form-name.field').props['value']).toBe('Rina');

    press('staff-add-form-save');
    await flush();
    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(screen.query('staff-added')).not.toBeNull();
  });

  test('leaving with something typed asks before throwing it away', async () => {
    const { screen, props, press, type } = setup();
    await flush();
    press('staff-add');
    type('staff-add-form-name.field', 'Rina');
    press('staff-screen.back');
    expect(screen.query('staff-add-form-discard')).not.toBeNull();
    press('staff-add-form-discard.confirm');
    expect(screen.query('staff-list')).not.toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe('an active person', () => {
  test('changing only the role sends only the role, then says it saved', async () => {
    const { screen, props, press } = setup();
    await flush();
    press(`staff-member-${BUDI.id}`);
    press('staff-edit-form-role-cashier');
    press('staff-edit-form-role-technician');
    press('staff-edit-form-save');
    await flush();

    expect(props.onUpdate).toHaveBeenCalledExactlyOnceWith(BUDI.id, { roleIds: ['r-tech'] });
    expect(textsIn(screen.get('staff-notice')).join(' ')).toContain(t('auth.staff.saved'));
  });

  test('saving with nothing changed just goes back', async () => {
    const { screen, props, press } = setup();
    await flush();
    press(`staff-member-${BUDI.id}`);
    press('staff-edit-form-save');
    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(screen.query('staff-list')).not.toBeNull();
  });

  test('deactivating asks first, then deactivates THAT person', async () => {
    const { screen, props, press } = setup();
    await flush();
    press(`staff-member-${BUDI.id}`);
    press('staff-deactivate');
    expect(props.onSetActive).not.toHaveBeenCalled();
    press('staff-deactivate-confirm.confirm');
    await flush();
    expect(props.onSetActive).toHaveBeenCalledExactlyOnceWith(BUDI.id, false);
    expect(textsIn(screen.get('staff-notice')).join(' ')).toContain(
      t('auth.staff.deactivated', { name: BUDI.name }),
    );
  });

  test('the confirm names a store device that has not synced since, asked about THAT person', async () => {
    const lastContactAt = new Date(2026, 11, 9, 8, 12).getTime();
    const beforeLeaving = vi.fn(() =>
      Promise.resolve({
        devices: [{ id: 'd-pc', storeId: 's-1', name: 'Komputer kasir', lastContactAt }],
        holds: [],
      }),
    );
    const { screen, props, press } = setup({ beforeLeaving });
    await flush();
    press(`staff-member-${BUDI.id}`);
    press('staff-deactivate');
    await flush();
    expect(beforeLeaving).toHaveBeenCalledExactlyOnceWith(BUDI.id);
    const message = textsIn(screen.get('staff-deactivate-confirm')).join(' ');
    expect(message).toContain('Komputer kasir belum disinkronkan sejak');
    expect(message).toContain(t('auth.staff.deactivateBody'));
    // A warning, not a block: the owner may still go ahead.
    press('staff-deactivate-confirm.confirm');
    await flush();
    expect(props.onSetActive).toHaveBeenCalledExactlyOnceWith(BUDI.id, false);
  });

  describe('with two stores', () => {
    const workplaces = () =>
      Promise.resolve({
        homeStoreId: 's-1',
        stores: [
          { id: 's-1', name: 'Toko Sorong' },
          { id: 's-2', name: 'Toko Manokwari' },
        ],
        people: [
          { id: BUDI.id, name: BUDI.name, roleIds: ['r-cashier'], storeIds: ['s-1'] },
          { id: 'u-far', name: 'Melki', roleIds: ['r-tech'], storeIds: ['s-2'] },
        ],
      });

    test('moving someone asks first, and tells what they still hold here', async () => {
      const holds = vi.fn(() => Promise.resolve({ servisan: 2, kasbon: 0, handedCash: 0 }));
      let members = [ME, BUDI];
      const { screen, props, press } = setup({
        workplaces,
        holds,
        load: () => Promise.resolve({ roles: ROLES, members }),
        onUpdate: vi.fn(() => {
          // They are no longer this store's once the server took it.
          members = [ME];
          return Promise.resolve();
        }),
      });
      await flush();
      press(`staff-member-${BUDI.id}`);
      press('staff-place-s-1');
      press('staff-edit-form-save');
      expect(textsIn(screen.get('staff-place-problem')).join(' ')).toBe(
        t('auth.staff.problem.placeMissing'),
      );
      press('staff-place-s-2');
      press('staff-edit-form-save');
      await flush();
      expect(textsIn(screen.get('staff-move-confirm')).join(' ')).toContain('2 servisannya');
      expect(props.onUpdate).not.toHaveBeenCalled();
      press('staff-move-confirm.confirm');
      await flush();
      expect(props.onUpdate).toHaveBeenCalledExactlyOnceWith(BUDI.id, { storeIds: ['s-2'] });
      expect(textsIn(screen.get('staff-notice')).join(' ')).toContain(
        t('auth.staff.moved', { name: BUDI.name, stores: 'Toko Manokwari' }),
      );
    });

    test('taking someone here from their old store says what they hold there', async () => {
      const { screen, press } = setup({
        workplaces,
        beforeLeaving: () =>
          Promise.resolve({
            devices: [],
            holds: [
              { storeId: 's-1', storeName: 'Toko Sorong', servisan: 9, kasbon: 0, handedCash: 0 },
              {
                storeId: 's-2',
                storeName: 'Toko Manokwari',
                servisan: 4,
                kasbon: 150_000,
                handedCash: 75_000,
              },
            ],
          }),
      });
      await flush();
      press('staff-add');
      press('staff-elsewhere');
      press('staff-elsewhere-u-far');
      press('staff-place-s-2');
      press('staff-edit-form-save');
      await flush();
      const message = textsIn(screen.get('staff-move-confirm')).join(' ');
      expect(message).toContain('Di Toko Manokwari: 4 servisannya');
      expect(message).toContain('150.000 belum lunas');
      expect(message).toContain('75.000 yang disetor ke pemilik belum dikonfirmasi');
      expect(message).not.toContain('9 servisannya');
    });

    test('working at both takes no confirm; someone of the other store is picked, not added', async () => {
      const { props, press } = setup({ workplaces });
      await flush();
      press('staff-add');
      press('staff-elsewhere');
      press('staff-elsewhere-u-far');
      press('staff-edit-form-save');
      await flush();
      expect(props.onUpdate).toHaveBeenCalledExactlyOnceWith('u-far', { storeIds: ['s-2', 's-1'] });
      expect(props.onCreate).not.toHaveBeenCalled();
    });
  });

  test('with no unsynced device, or no answer, the confirm says only the consequence', async () => {
    const { screen, press } = setup({
      beforeLeaving: vi.fn(() => Promise.reject(new StaffAdminError('offline'))),
    });
    await flush();
    press(`staff-member-${BUDI.id}`);
    press('staff-deactivate');
    await flush();
    const message = textsIn(screen.get('staff-deactivate-confirm')).join(' ');
    expect(message).toContain(t('auth.staff.deactivateBody'));
    expect(message).not.toContain('belum disinkronkan sejak');
  });

  test('the server refusing a change shows why and stays on the page', async () => {
    const { screen, press } = setup({
      onSetActive: vi.fn(() => Promise.reject(new StaffAdminError('denied'))),
    });
    await flush();
    press(`staff-member-${BUDI.id}`);
    press('staff-deactivate');
    press('staff-deactivate-confirm.confirm');
    await flush();
    expect(textsIn(screen.get('staff-edit-form-failure')).join(' ')).toContain(
      t('auth.staff.failure.denied'),
    );
    expect(screen.query('staff-edit-form')).not.toBeNull();
  });

  test('someone with no PIN can get one from their page', async () => {
    const { props, press } = setup();
    await flush();
    press(`staff-member-${NOPIN.id}`);
    press('staff-edit-make-pin');
    expect(props.onMakePin).toHaveBeenCalledExactlyOnceWith(NOPIN.id);
  });
});

describe('leaving the form for another page with changes not saved', () => {
  const web = {
    read: () => Promise.resolve(null),
    set: () => Promise.resolve(),
    clear: () => Promise.resolve(),
  };

  test('“Buat PIN” asks first: staying keeps what was typed, leaving goes there', async () => {
    const { screen, press, type, props } = setup();
    await flush();
    press(`staff-member-${NOPIN.id}`);
    type('staff-edit-form-name.field', 'Dewi Baru');
    press('staff-edit-make-pin');
    expect(props.onMakePin).not.toHaveBeenCalled();
    press('staff-edit-form-discard.cancel');
    expect(screen.get('staff-edit-form-name.field').props['value']).toBe('Dewi Baru');
    press('staff-edit-make-pin');
    press('staff-edit-form-discard.confirm');
    expect(props.onMakePin).toHaveBeenCalledWith(NOPIN.id);
  });

  test('“Akses web” asks first after a change of role', async () => {
    const { screen, press } = setup({ webLogin: web });
    await flush();
    press(`staff-member-${BUDI.id}`);
    await flush();
    press('staff-edit-form-role-technician');
    press('staff-edit-web');
    expect(screen.query('staff-edit-form')).not.toBeNull();
    press('staff-edit-form-discard.confirm');
    expect(screen.query('staff-edit-form')).toBeNull();
  });

  test('“Sudah bekerja di toko lain?” asks first once a name is typed', async () => {
    const stores = [
      { id: 's-1', name: 'Toko Satu' },
      { id: 's-2', name: 'Toko Dua' },
    ];
    const people = [{ id: 'u-far', name: 'Melki', roleIds: ['r-tech'], storeIds: ['s-2'] }];
    const { screen, press, type } = setup({
      workplaces: () => Promise.resolve({ homeStoreId: 's-1', stores, people }),
    });
    await flush();
    press('staff-add');
    type('staff-add-form-name.field', 'Yuli');
    press('staff-elsewhere');
    expect(screen.query('staff-add-form')).not.toBeNull();
    press('staff-add-form-discard.confirm');
    expect(screen.query('staff-elsewhere-u-far')).not.toBeNull();
  });
});

test('a deactivated person can be reactivated', async () => {
  const { screen, props, press } = setup();
  await flush();
  press(`staff-member-${GONE.id}`);
  expect(screen.query('staff-inactive-page')).not.toBeNull();
  press('staff-reactivate');
  await flush();
  expect(props.onSetActive).toHaveBeenCalledExactlyOnceWith(GONE.id, true);
  expect(screen.query('staff-list')).not.toBeNull();
});

describe('Akses web', () => {
  function web(login: string | null) {
    return {
      read: vi.fn(() => Promise.resolve(login)),
      set: vi.fn(() => Promise.resolve()),
      clear: vi.fn(() => Promise.resolve()),
    };
  }

  test('gives a first sign-in under a name made from the person’s name', async () => {
    const webLogin = web(null);
    const { screen, press, type } = setup({ webLogin });
    await flush();
    press(`staff-member-${BUDI.id}`);
    await flush();
    expect(textsIn(screen.get('staff-edit-web')).join(' ')).toContain(t('auth.staff.webNone'));
    press('staff-edit-web');
    expect(screen.query('staff-web-clear')).toBeNull();
    press('staff-web-save');
    expect(webLogin.set).not.toHaveBeenCalled();
    type('staff-web-password.field', 'rahasia-budi-1');
    press('staff-web-save');
    await flush();
    expect(webLogin.set).toHaveBeenCalledWith(BUDI.id, 'budi', 'rahasia-budi-1');
    expect(textsIn(screen.get('staff-notice')).join(' ')).toContain('budi');
  });

  test('takes a sign-in away only after the confirm', async () => {
    const webLogin = web('budi');
    const { press } = setup({ webLogin });
    await flush();
    press(`staff-member-${BUDI.id}`);
    await flush();
    press('staff-edit-web');
    press('staff-web-clear');
    expect(webLogin.clear).not.toHaveBeenCalled();
    press('staff-web-clear-confirm.confirm');
    await flush();
    expect(webLogin.clear).toHaveBeenCalledWith(BUDI.id);
  });

  test('a taken account name is said, and the page stays', async () => {
    const webLogin = web(null);
    webLogin.set.mockRejectedValueOnce(new WebLoginError('loginTaken'));
    const { screen, press, type } = setup({ webLogin });
    await flush();
    press(`staff-member-${BUDI.id}`);
    await flush();
    press('staff-edit-web');
    type('staff-web-password.field', 'rahasia-budi-1');
    press('staff-web-save');
    await flush();
    expect(textsIn(screen.get('staff-web-failure')).join(' ')).toContain(
      t('auth.staff.webLoginTaken'),
    );
    expect(screen.query('staff-web')).not.toBeNull();
  });

  test('no row without the controls', async () => {
    const { screen, press } = setup();
    await flush();
    press(`staff-member-${BUDI.id}`);
    expect(screen.query('staff-edit-web')).toBeNull();
  });
});
