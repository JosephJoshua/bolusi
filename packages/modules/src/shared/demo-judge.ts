/**
 * The made-up store's ports, held to what the real module says of each command and query: its name,
 * its input, the permission it asks for, and what the command itself refuses. What the core would
 * refuse before anything is recorded, the previews and Latihan refuse too, from the same code.
 */
import {
  DomainError,
  describeParseFailure,
  type CommandContext,
  type CommandHandlerResult,
  type ModuleOperations,
} from '@bolusi/core';

interface Declared {
  readonly permission: string;
  readonly input: { parse(value: unknown): unknown };
}

interface DeclaredCommand extends Declared {
  readonly handler: (input: unknown, ctx: CommandContext) => unknown;
}

/** A query as a command's handler names it. */
type Read = (
  query: { readonly name: string; readonly permission: string },
  input: unknown,
) => Promise<unknown>;

/** Who acts in the made-up store, and how a command reads it. */
export interface DemoCommands {
  readonly context: () => Pick<
    CommandContext,
    'tenantId' | 'storeId' | 'deviceId' | 'userId' | 'limitOf'
  >;
  readonly holds: (userId: string, permission: string) => boolean;
  readonly read: Read;
  /** What whoever writes a record of this type must hold, as its module declares it. */
  readonly permissionOf: (opType: string) => string | null | undefined;
}

type Call = (name: string, input: unknown, ...rest: unknown[]) => Promise<unknown>;

interface Issue {
  readonly code: string;
  readonly path: readonly PropertyKey[];
  readonly errors?: readonly (readonly Issue[])[];
}

/** An id of the made-up store ("t-7", "item-demo-ic-power"), alone or as an account's. */
const MADE_UP_ID = /^(?:account:)?[a-z0-9]+(?:-[a-z0-9]+)*$/;

const realIds = new Map<string, string>();
const madeUpIds = new Map<string, string>();
const REAL_ID = '01920000-0000-7000-8000-d';
/** The real id that stands for a made-up one while its input is judged, always the same. */
function realId(madeUp: string): string {
  const known = realIds.get(madeUp);
  if (known !== undefined) return known;
  const id = `${REAL_ID}${String(realIds.size).padStart(11, '0')}`;
  realIds.set(madeUp, id);
  madeUpIds.set(id, madeUp);
  return id;
}

/** `value` with every real id that stood for a made-up one written as the made-up one again. */
function withMadeUpIds(value: unknown): unknown {
  if (typeof value === 'string') {
    const at = value.indexOf(REAL_ID);
    if (at === -1) return value;
    return value.slice(0, at) + (madeUpIds.get(value.slice(at)) ?? value.slice(at));
  }
  if (Array.isArray(value)) return value.map(withMadeUpIds);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, withMadeUpIds(one)]));
}

function issuesOf(error: unknown): readonly Issue[] {
  return (error as { readonly issues?: readonly Issue[] }).issues ?? [];
}

/** Every place whose format was refused, those inside a choice of shapes included. */
function badFormats(issues: readonly Issue[], at: readonly PropertyKey[] = []): PropertyKey[][] {
  return issues.flatMap((issue) => {
    const path = [...at, ...issue.path];
    if (issue.errors !== undefined) return issue.errors.flatMap((some) => badFormats(some, path));
    return issue.code === 'invalid_format' ? [path] : [];
  });
}

/** `value` with the made-up id at `path` written as a real one; null when none is there. */
function withRealId(value: unknown, path: readonly PropertyKey[]): unknown {
  const [key, ...rest] = path;
  if (key === undefined) {
    // One already written as a real id is refused for its format still: no id belongs there.
    if (typeof value !== 'string' || !MADE_UP_ID.test(value) || value.includes(REAL_ID)) {
      return null;
    }
    return value.startsWith('account:')
      ? `account:${realId(value.slice('account:'.length))}`
      : realId(value);
  }
  if (typeof value !== 'object' || value === null) return null;
  const inner = withRealId((value as Record<PropertyKey, unknown>)[key], rest);
  if (inner === null) return null;
  if (Array.isArray(value)) return value.map((one, i) => (i === Number(key) ? inner : one));
  return { ...value, [key]: inner };
}

/** The input as the declaration's own schema reads it; the made-up store's ids may be its own. */
export function judgeInput(declared: Pick<Declared, 'input'>, input: unknown): unknown {
  let judged = input;
  for (;;) {
    try {
      return withMadeUpIds(declared.input.parse(judged));
    } catch (error) {
      const next = badFormats(issuesOf(error)).reduce<unknown>(
        (value, path) => withRealId(value, path) ?? value,
        judged,
      );
      if (next === judged) throw error;
      judged = next;
    }
  }
}

/**
 * What the real command refuses, asked of its own handler: it reads the made-up store, and what it
 * would record is dropped but for its types. What a rule judges from what is already recorded is not asked here: the
 * made-up command refuses that itself, and the twin tests hold it to the real module.
 */
export async function judgeCommand(
  handler: DeclaredCommand['handler'],
  input: unknown,
  { context, holds, read }: Omit<DemoCommands, 'permissionOf'>,
): Promise<readonly string[]> {
  const who = context();
  let ids = 0;
  const ctx = {
    ...who,
    op: (draft: object) => draft,
    newId: () => `${REAL_ID}f${String((ids += 1)).padStart(10, '0')}`,
    randomBytes: (length: number) => new Uint8Array(length),
    sha256: () => new Uint8Array(32),
    requirePermission: (permission: string) =>
      holds(who.userId, permission)
        ? Promise.resolve()
        : Promise.reject(new DomainError('PERMISSION_DENIED', { permission })),
    colleagueHasPermission: holds,
    query: read,
  } as unknown as CommandContext;
  const { ops } = (await handler(input, ctx)) as CommandHandlerResult<unknown>;
  return ops.map(({ type }) => type);
}

/**
 * `port` with each call judged by `module`'s own declaration before the made-up store runs it.
 * `holds` is what the person may do, not what a store visit offers: the core judges the same.
 */
export function judgedPort<P extends object>(
  module: ModuleOperations,
  port: P,
  holds: (permission: string) => boolean,
  commands?: DemoCommands,
): P {
  const judged =
    (declarations: object, call: Call, handled?: DemoCommands): Call =>
    (name, input, ...rest) => {
      const declared = (declarations as Readonly<Record<string, Declared>>)[name];
      if (declared === undefined) return Promise.reject(new Error(`the module has no ${name}`));
      let parsed: unknown;
      try {
        parsed = judgeInput(declared, input);
      } catch (error) {
        return Promise.reject(
          new DomainError('VALIDATION_FAILED', {
            target: name,
            issue: describeParseFailure(error),
          }),
        );
      }
      if (!holds(declared.permission)) {
        return Promise.reject(new DomainError('PERMISSION_DENIED', { target: name }));
      }
      if (handled === undefined) return call(name, parsed, ...rest);
      return judgeCommand((declared as DeclaredCommand).handler, parsed, handled).then((types) => {
        // Each record asks for its own permission besides the command's, as the core's do.
        for (const type of types) {
          const permission = handled.permissionOf(type);
          if (typeof permission !== 'string') throw new Error(`${type} declares no permission`);
          if (!holds(permission)) throw new DomainError('PERMISSION_DENIED', { permission });
        }
        return call(name, parsed, ...rest);
      });
    };
  const { query, run } = port as unknown as { readonly query: Call; readonly run: Call };
  return Object.defineProperties({} as P, {
    ...Object.getOwnPropertyDescriptors(port),
    query: { value: judged(module.queries, query), enumerable: true, writable: true },
    run: { value: judged(module.commands, run, commands), enumerable: true, writable: true },
  });
}
