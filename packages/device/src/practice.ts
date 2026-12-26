/**
 * What Latihan's made-up store has besides the modules' own: its staff list and Beranda's figures,
 * held in memory. Each is there for whoever has it in the real store.
 */
import { AUTH_PERMISSION } from '@bolusi/core';
import { opensBeranda } from '@bolusi/modules/repair';
import { DEMO_REPAIR_ROLES } from '@bolusi/modules/repair/demo';
import { storeDayOf } from '@bolusi/schemas';

import type { ChatController } from './bootstrap/chat.js';
import type { OverviewControls } from './bootstrap/assistant.js';
import type { StaffControls } from './bootstrap/staff.js';
import { createDemoAssistantControls } from './models/assistant/demo.js';
import { createPracticeChat } from './models/chat/practice.js';
import { createDemoStaff } from './models/staff/demo.js';

/** The role catalog key each person of the made-up store holds. */
const ROLE_KEYS = {
  owner: 'main_owner',
  storeOwner: 'store_owner',
  manager: 'manager',
  counter: 'cashier',
  technician: 'technician',
  accountant: 'accountant',
} as const;

export function practiceControls({
  hasPermission,
  chats,
  name,
  names,
  storeName,
  now,
  hear,
}: {
  /** What the person practising may do in the real store. */
  readonly hasPermission: (permission: string) => boolean;
  /** Everyone's name in the made-up store, by id. */
  readonly names: Readonly<Record<string, string>>;
  /** The staff chat is theirs in the real store. */
  readonly chats: boolean;
  /** The person practising. */
  readonly name: string;
  readonly storeName: string;
  readonly now: () => number;
  /** Told each change that went through. */
  readonly hear: (command: string, input: Readonly<Record<string, unknown>>) => void;
}): {
  readonly staff: StaffControls | undefined;
  readonly overview: OverviewControls | undefined;
  readonly chat: ChatController | undefined;
} {
  const staff = createDemoStaff({
    people: (Object.keys(ROLE_KEYS) as (keyof typeof ROLE_KEYS)[]).map((role) => {
      const { userId, name } = DEMO_REPAIR_ROLES[role];
      return { userId, name: names[userId] ?? name, roleKey: ROLE_KEYS[role] };
    }),
    home: { id: 's-practice', name: storeName, kind: 'store' },
    now: now(),
  });
  return {
    staff: hasPermission(AUTH_PERMISSION.userCreate)
      ? {
          ...staff,
          tenantAdmin: hasPermission(AUTH_PERMISSION.roleManage),
          canSetLimits: hasPermission(AUTH_PERMISSION.limitManage),
          // Nobody has left this store, so no work of theirs waits.
          heldWork: { ...staff.heldWork, list: () => Promise.resolve([]) },
          onCreate: async (draft) => {
            const made = await staff.onCreate(draft);
            hear('addStaff', { ...draft });
            return made;
          },
          onSetLimits: async (roleId, limits) => {
            await staff.onSetLimits(roleId, limits);
            hear('setLimits', { roleId, ...limits });
          },
        }
      : undefined,
    overview: opensBeranda({ hasPermission })
      ? // The day Laporan opens on, which reads the device's own clock.
        createDemoAssistantControls({ today: storeDayOf(Date.now()) })
      : undefined,
    chat: chats ? createPracticeChat({ name, storeName, now, hear }) : undefined,
  };
}
