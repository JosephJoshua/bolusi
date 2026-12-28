// What an answer of Tanya AI was made from, kept with it (docs/ai.md, "Answering a question").
import { z } from 'zod';

/** What an answer was made from, kept so a follow-up goes on from it. */
export const AskTrace = z.object({
  rounds: z.array(z.array(z.object({ name: z.string(), args: z.unknown(), result: z.unknown() }))),
  /** The customers named so far in the conversation, by the mark the model knows them by. */
  names: z.record(z.string(), z.string()),
  /** It, or an answer before it that it was told of, was read by a private tool. */
  private: z.boolean().optional(),
});
export type AskTrace = z.infer<typeof AskTrace>;

/** What a reminder's question was made from, kept with it as an earlier question's is. */
export type Unattended = Pick<AskTrace, 'names' | 'private'>;

const Switched = z.object({ switched: z.object({ id: z.string().uuid(), on: z.boolean() }) });

/** The reminders an answer switched, by what each is to be: the last word on one stands. */
export function switchedIn(trace: AskTrace | null): ReadonlyMap<string, boolean> {
  const calls = trace?.rounds.flat().filter(({ name }) => name === 'switch_reminder') ?? [];
  return new Map(
    calls.flatMap(({ result }) => {
      const read = Switched.safeParse(result);
      return read.success ? [[read.data.switched.id, read.data.switched.on] as const] : [];
    }),
  );
}
