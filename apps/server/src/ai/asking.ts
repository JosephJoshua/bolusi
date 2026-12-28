// Asking Tanya AI as a person: what they may ask about, who they are to the assistant, and one
// question answered with every look-up run as them. The chat asks so (routes/ai.ts), and so does a
// reminder that comes while nobody is there (reminder-run.ts).
import { limitOfAllowance, PLATFORM_PERMISSION, rolesHeld } from '@bolusi/core';
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import { draftIdOf, type App, type AskStep } from '@bolusi/schemas';

import {
  allowanceWithDirectory,
  grantsReading,
  loadUserDirectory,
  ownsBusiness,
  storesGranting,
  type Actor,
} from '../auth/permissions.js';
import { ApiError } from '../errors.js';

import { answerQuestion, justAsked, type Answered, type AskHooks, type AskTurn } from './ask.js';
import type { FileAsked } from './ask-files.js';
import type { PhotoPart } from './ask-photos.js';
import { runTool } from './ask-tools.js';
import { costCategories } from './catalog.js';
import type { AiGateway } from './gateway.js';
import { learningOf, memoriesOf, type Keeper } from './memories.js';
import { offeredRepairs } from './intake-draft.js';
import { activeSuppliers } from './order-draft.js';
import { savedSaid } from './saved-drafts.js';
import type { AskPerson, ToolOutcome } from './tool-kit.js';
import type { Unattended } from './trace.js';
import { otherStores } from './transfer-draft.js';

/** The stores a person may ask AI about, and what they may read in each of them. */
export interface AskingScope {
  readonly userId: string;
  readonly storeIds: readonly string[];
  readonly readable: (permissionId: string) => Promise<readonly string[]>;
  readonly actor: Actor;
}

/**
 * The stores where the person holds `gate`, and a reader of the stores where they may also read what
 * a measure counts (catalog.ts). Refused when they hold it nowhere.
 */
export async function scopeOf(
  db: TenantDb,
  actor: Actor,
  gate: string | readonly string[] = PLATFORM_PERMISSION.aiAsk,
): Promise<AskingScope> {
  const { userId, tenantId } = actor;
  const held = async (permissionId: string) =>
    (await storesGranting(db, { userId, tenantId, permissionId })).storeIds;
  const gates = typeof gate === 'string' ? [gate] : gate;
  const storeIds = [...new Set((await Promise.all(gates.map(held))).flat())];
  if (storeIds.length === 0) throw new ApiError('PERMISSION_DENIED');
  return {
    userId,
    storeIds,
    readable: async (permissionId) =>
      (await held(permissionId)).filter((id) => storeIds.includes(id)),
    actor,
  };
}

/** The person with the roles they hold in each store, for what Kas keeps to some roles. */
export async function withRoles(
  db: TenantDb,
  scope: AskingScope,
): Promise<Pick<AskPerson, 'readable' | 'rolesIn'>> {
  const { userId, tenantId } = scope.actor;
  const directory = await loadUserDirectory(db, tenantId, userId);
  return {
    readable: scope.readable,
    rolesIn: (storeId) => rolesHeld(directory, { userId, tenantId, storeId }),
  };
}

/** Whose notes the person keeps: their own, and an owner the business's. */
export const keeperOf = async (db: TenantDb, userId: string): Promise<Keeper> => ({
  userId,
  owner: await ownsBusiness(db, userId),
});

/** Who asks Tanya AI, with the lists the assistant fills work in from. */
export async function askPerson(
  db: TenantDb,
  scope: AskingScope,
  storeId: string,
  now: number,
  app: App,
): Promise<AskPerson> {
  const { userId } = scope;
  const { tenantId } = scope.actor;
  const holds = async (permission: string) => (await scope.readable(permission)).includes(storeId);
  const keeper = await keeperOf(db, userId);
  const directory = await loadUserDirectory(db, tenantId, userId);
  const takesIn = await holds(REPAIR_PERMISSION.intake);
  const pricesRepairs =
    (await holds(REPAIR_PERMISSION.managePrices)) ||
    (await holds(REPAIR_PERMISSION.setStorePrices));
  return {
    tenantId,
    userId,
    storeId,
    app,
    stores: await db
      .selectFrom('stores')
      .select(['id', 'name'])
      .where('id', 'in', [...scope.storeIds])
      .orderBy('name')
      .execute(),
    readable: scope.readable,
    holds: (permissionId, at) =>
      scope.storeIds.includes(at) &&
      grantsReading(directory, { userId, tenantId, storeId: at, permissionId }),
    limitOf: (permissionId, at) =>
      scope.storeIds.includes(at)
        ? limitOfAllowance(
            allowanceWithDirectory(directory, { userId, tenantId, storeId: at, permissionId }),
          )
        : 0,
    rolesIn: (await withRoles(db, scope)).rolesIn,
    reportStoreIds: await scope.readable(PLATFORM_PERMISSION.viewOverview),
    // The Kas and Belanja forms judge the rest when they are saved.
    costCategories: (await holds(MONEY_PERMISSION.moveCash)) ? await costCategories(db) : null,
    suppliers: (await holds(PURCHASING_PERMISSION.buy)) ? await activeSuppliers(db) : null,
    sendsTo: (await holds(INVENTORY_PERMISSION.transfer)) ? await otherStores(db, storeId) : null,
    takesIn,
    pricesRepairs,
    pricesGoods:
      (await holds(SALES_PERMISSION.setPrices)) || (await holds(SALES_PERMISSION.setStorePrices)),
    repairs: takesIn || pricesRepairs ? await offeredRepairs(db, tenantId, storeId) : null,
    messagesCustomers: takesIn,
    owner: keeper.owner,
    learns: (await learningOf(db, userId)).learns,
    memories: await memoriesOf(db, keeper, now),
  };
}

export interface AnswerDeps {
  readonly forTenant: ForTenant;
  readonly ai?: AiGateway | undefined;
  readonly now: () => number;
}

/** One question answered as the person, each round of look-ups read as they stand then. */
export async function answerAs(
  deps: AnswerDeps,
  asked: {
    readonly question: string;
    readonly history: readonly AskTurn[];
    readonly person: AskPerson;
    /** Read anew for every round. */
    readonly scope: (db: TenantDb) => Promise<AskingScope>;
    /** Nobody is there to check work, answer a question back, or have something remembered. */
    readonly unattended?: Unattended;
    readonly photos?: readonly PhotoPart[];
    readonly files?: readonly FileAsked[];
  },
  follow: {
    readonly call: AskHooks['call'];
    readonly step: (step: AskStep) => void;
    readonly text: (soFar: string) => void;
  },
): Promise<Answered> {
  const { question, history, person, unattended, photos, files = [] } = asked;
  return answerQuestion(
    {
      question,
      history,
      person,
      ...(unattended === undefined ? {} : { unattended }),
      ...(photos === undefined ? {} : { photos }),
      files,
    },
    {
      ...follow,
      runTools: (calls, names, notes) =>
        deps.forTenant(person.tenantId, async (db) => {
          const now = await askPerson(
            db,
            await asked.scope(db),
            person.storeId,
            deps.now(),
            person.app,
          );
          const out: ToolOutcome[] = [];
          for (const one of calls) {
            out.push(
              await runTool(one, {
                db,
                person: now,
                names,
                notes,
                files: [...history.flatMap((turn) => turn.filesRead ?? []), ...files],
                said: [...history.slice(-1).map((turn) => turn.question), question].join('\n'),
                words: justAsked(history) ? `${history.at(-1)!.question}\n${question}` : question,
                earlier: history
                  .flatMap((turn) =>
                    turn.drafts.filter(
                      (draft) => turn.dropped?.includes(draftIdOf(turn.turnId, draft)) !== true,
                    ),
                  )
                  .reverse(),
                now: deps.now(),
                paidKey: deps.ai?.paidKeyFor?.('assistant') === true,
              }),
            );
          }
          return out;
        }),
      saved: (work) =>
        deps.forTenant(person.tenantId, async (db) => {
          const said = new Map<string, string>();
          for (const one of work) {
            const saved = await savedSaid(db, person, one);
            if (saved !== null) said.set(one.id, saved);
          }
          return said;
        }),
      now: deps.now,
    },
  );
}
