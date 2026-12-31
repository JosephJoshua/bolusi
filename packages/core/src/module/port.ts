// A module's commands and queries bound to one signed-in user, by name and fully typed.
//
// Screens and other clients (mobile, desktop) call `port.query('listTickets', …)` and
// `port.run('openTicket', …)` instead of each app hand-writing one wrapper per command. The types
// come from the module definition itself, so a renamed command or a changed input is a compile
// error at every caller. Permission checks stay where they are: in the runtimes this delegates to.
import type { z } from 'zod';

import { limitOfAllowance, type LimitRoom } from '../authz/limits.js';
import type { CommandIdentity, InputParser, QueryHandle } from '../runtime/ctx.js';
import type {
  CommandDefinition,
  CommandHandlerResult,
  CommandOutcome,
} from '../runtime/execute.js';
import { DomainError } from '../errors/domain-error.js';
import { needsApprovalPin } from './op-rules.js';
import type { ModuleRuntime } from './runtime.js';

/** The commands and queries of a defined module, as `defineModule` returns them. */
export interface ModuleOperations {
  readonly commands: object;
  readonly queries: object;
}

/** What a caller passes: a zod schema's input type (defaults optional), else the parsed type. */
type CallerInput<D> = D extends { readonly input: infer P }
  ? P extends z.ZodType
    ? z.input<P>
    : P extends InputParser<infer T>
      ? T
      : never
  : never;

type QueryOutput<Q> = Q extends { readonly handler: (...args: never[]) => infer O }
  ? Awaited<O>
  : never;

type CommandResult<C> = C extends { readonly handler: (...args: never[]) => infer R }
  ? Awaited<R> extends CommandHandlerResult<infer T>
    ? T
    : never
  : never;

/**
 * Where a command's input came from, when not typed by the person alone: a form Tanya AI filled
 * (docs/ai.md, "Drafted work"). The person still pressed the form's own button; the op carries
 * the mark (`agentInitiated`, with the answer's turn id as `agentConversationId`) so history says
 * it was drafted by AI.
 */
export interface CommandFrom {
  /** The Tanya AI answer whose draft filled the form. */
  readonly aiTurnId: string;
}

export type QueryName<M extends ModuleOperations> = keyof M['queries'] & string;
export type CommandName<M extends ModuleOperations> = keyof M['commands'] & string;

export interface ModulePort<M extends ModuleOperations> {
  /** The signed-in user every call runs as. */
  readonly userId: string;
  /** Run a query (04 §6). A denied read throws `PERMISSION_DENIED`, never returns empty. */
  query<K extends QueryName<M>>(
    name: K,
    input: CallerInput<M['queries'][K]>,
  ): Promise<QueryOutput<M['queries'][K]>>;
  /** Run a command (04 §5): append locally and project, then resolve the handler's result. */
  run<K extends CommandName<M>>(
    name: K,
    input: CallerInput<M['commands'][K]>,
    from?: CommandFrom,
  ): Promise<CommandResult<M['commands'][K]>>;
  /** Whether the user holds a permission; for showing actions, not for enforcing them. */
  hasPermission(permissionId: string): boolean;
  /** A visit to a store that has closed: only what settles it is recorded there. */
  readonly settling?: boolean;
  /**
   * Whether a colleague holds a permission in this store, for pickers such as "assign to a
   * technician". Same evaluator and scope as `hasPermission`, only for another user.
   */
  colleagueHasPermission(userId: string, permissionId: string): boolean;
  /**
   * The most the user may use a limited permission for on one servisan or sale (a discount, a
   * refund, a phone handed over unpaid), whatever they used today: null when nothing limits them, 0
   * when they do not hold it. What an amount is held to is {@link roomOf}.
   */
  limitOf(permissionId: string): number | null;
  /**
   * How far the user may go on `record` now (null: one not saved yet): their limit, or what is left
   * of their day. Null when nothing limits them. For showing what is within reach; the op's rule
   * decides on save.
   */
  roomOf(permissionId: string, record: string | null): LimitRoom | null;
  /**
   * A fresh id from the runtime's id source. A form takes one up front for the record it will
   * create and keeps it in its draft, so a draft restored after the app died mid-submit cannot
   * create that record twice.
   */
  newId(): string;
}

export function bindModulePort<M extends ModuleOperations, DB>(
  module: M,
  runtime: ModuleRuntime<DB>,
  identity: CommandIdentity,
): ModulePort<M> {
  const ctx = runtime.commands.createContext(identity.userId);
  const queries = module.queries as Readonly<Record<string, QueryHandle<unknown, unknown>>>;
  const commands = module.commands as Readonly<Record<string, CommandDefinition<unknown, unknown>>>;
  return {
    userId: identity.userId,
    query: (name, input) =>
      runtime.queries.execute(queries[name]!, input, identity) as Promise<never>,
    run: async (name, input, from) => {
      // A form Tanya AI filled runs as the person, marked as drafted by AI.
      const runCtx =
        from === undefined
          ? ctx
          : runtime.commands.createContext(identity.userId, {
              agentInitiated: true,
              agentConversationId: from.aiTurnId,
            });
      const execute = (): Promise<CommandOutcome<unknown>> =>
        runtime.commands.execute(commands[name]!, input, runCtx);
      const outcome = await retryAfterDecision(execute, (about) => {
        const ask = runtime.askDecision?.() ?? null;
        return ask === null ? Promise.resolve(false) : ask(identity.userId, about);
      });
      // A screen awaits the result to navigate (the new ticket's id); a handler that returned none
      // is a module bug, surfaced here rather than as `undefined` deep in a screen.
      if (outcome.result === undefined) {
        throw new Error(`command ${name} returned no result (04 §5.1); a handler must return one`);
      }
      return outcome.result as never;
    },
    hasPermission: (permissionId) =>
      runtime.commands.offers(permissionId) &&
      runtime.commands.enforcementPoint.hasPermission(identity, permissionId),
    settling: runtime.commands.settling,
    colleagueHasPermission: (userId, permissionId) =>
      runtime.commands.enforcementPoint.hasPermission({ ...identity, userId }, permissionId),
    limitOf: (permissionId) =>
      limitOfAllowance(runtime.commands.enforcementPoint.allowance(identity, permissionId)),
    roomOf: (permissionId, record) => runtime.commands.roomOf(identity, permissionId, record),
    newId: () => ctx.newId(),
  };
}

export { DECISION_NEEDS_PIN } from './op-rules.js';

/**
 * What a decision refused for want of the approval PIN was: the op type (`repair.ticket_opened`),
 * and the decision permission it used (`repair.discount`) with the amount its limit was checked for
 * when there was one, so the prompt can say what is being approved.
 */
export interface DecisionAbout {
  readonly opType: string;
  readonly permissionId: string | null;
  readonly amount: number | null;
}

/**
 * Asks `userId` for their approval PIN and resolves whether a decision session opened. `about` says
 * what is being approved; null when unknown.
 */
export type DecisionPrompt = (userId: string, about: DecisionAbout | null) => Promise<boolean>;

/** What a decision refusal names, for the prompt's "what is being approved" line. */
export function decisionAbout(error: unknown): DecisionAbout | null {
  const details = error instanceof DomainError ? error.details : undefined;
  const opType = details?.['opType'];
  if (typeof opType !== 'string') return null;
  const permissionId = details?.['decisionPermissionId'];
  const amount = details?.['decisionAmount'];
  return {
    opType,
    permissionId: typeof permissionId === 'string' ? permissionId : null,
    amount: typeof amount === 'number' && Number.isSafeInteger(amount) ? amount : null,
  };
}

/**
 * Run `attempt`; when it is refused for want of the approval PIN, `ask` for it, and run once more if
 * a decision session opened. Every app runs its commands through this, so no screen has to remember
 * to ask. A second refusal reaches the caller.
 */
export async function retryAfterDecision<T>(
  attempt: () => Promise<T>,
  ask: (about: DecisionAbout | null) => Promise<boolean>,
): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (!needsApprovalPin(error) || !(await ask(decisionAbout(error)))) throw error;
    return attempt();
  }
}

/**
 * `port` with each of its calls run through `retryAfterDecision`: an online call the server refused
 * for want of the approval PIN (an owner's change made from a shared device) asks for it and is sent
 * once more. Every app wraps the ports of such calls with this, so no screen has to remember to ask.
 */
export function askingDecision<P extends object>(
  port: P,
  ask: (about: DecisionAbout | null) => Promise<boolean>,
): P {
  const wrapped: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(port)) {
    wrapped[name] =
      typeof value === 'function'
        ? (...args: unknown[]) =>
            retryAfterDecision(
              () => (value as (...a: unknown[]) => Promise<unknown>).apply(port, args),
              ask,
            )
        : value;
  }
  return wrapped as P;
}
