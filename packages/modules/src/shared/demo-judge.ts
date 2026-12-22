/**
 * The made-up store's ports, held to what the real module says of each command and query: its name,
 * its input and the permission it asks for. What the core would refuse before a handler runs, the
 * previews and Latihan refuse too, from the same declaration.
 */
import { DomainError, describeParseFailure, type ModuleOperations } from '@bolusi/core';

interface Declared {
  readonly permission: string;
  readonly input: { parse(value: unknown): unknown };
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
const REAL_ID = '01920000-0000-7000-8000-d';
/** The real id that stands for a made-up one while its input is judged, always the same. */
function realId(madeUp: string): string {
  const known = realIds.get(madeUp);
  if (known !== undefined) return known;
  const id = `${REAL_ID}${String(realIds.size).padStart(11, '0')}`;
  realIds.set(madeUp, id);
  return id;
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

/** The input judged by the declaration's own schema; the made-up store's ids may be its own. */
function judgeInput(declared: Declared, input: unknown): void {
  let judged = input;
  for (;;) {
    try {
      declared.input.parse(judged);
      return;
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
 * `port` with each call judged by `module`'s own declaration before the made-up store runs it.
 * `holds` is what the person may do, not what a store visit offers: the core judges the same.
 */
export function judgedPort<P extends object>(
  module: ModuleOperations,
  port: P,
  holds: (permission: string) => boolean,
): P {
  const judged =
    (declarations: object, call: Call): Call =>
    (name, input, ...rest) => {
      const declared = (declarations as Readonly<Record<string, Declared>>)[name];
      if (declared === undefined) return Promise.reject(new Error(`the module has no ${name}`));
      try {
        judgeInput(declared, input);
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
      return call(name, input, ...rest);
    };
  const { query, run } = port as unknown as { readonly query: Call; readonly run: Call };
  return Object.defineProperties({} as P, {
    ...Object.getOwnPropertyDescriptors(port),
    query: { value: judged(module.queries, query), enumerable: true, writable: true },
    run: { value: judged(module.commands, run), enumerable: true, writable: true },
  });
}
