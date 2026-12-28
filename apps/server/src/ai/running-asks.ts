// Questions being answered now (docs/ai.md, "Answering a question"). One asked under an id of the
// device's own goes on when its connection is lost, and is followed again or stopped by that id.
import type { AskRes, AskStep } from '@bolusi/schemas';

/** What whoever waits for an answer is told while it is worked out. */
export interface AskListener {
  readonly step: (step: AskStep) => void;
  /** The answer written so far; '' when it starts over. */
  readonly text: (soFar: string) => void;
}

/** One question being answered, whoever listens. */
export class RunningAsk {
  readonly #listeners = new Set<AskListener>();
  readonly #signal: AbortSignal;
  #step: AskStep | null = null;
  #text = '';
  /** The answer, kept; rejects when there is none. */
  readonly answered: Promise<AskRes>;

  constructor(signal: AbortSignal, answer: (follow: AskListener) => Promise<AskRes>) {
    this.#signal = signal;
    this.answered = answer({
      step: (step) => {
        this.#step = step;
        for (const one of this.#listeners) one.step(step);
      },
      text: (soFar) => {
        this.#text = soFar;
        for (const one of this.#listeners) one.text(soFar);
      },
    });
    // Nobody may be waiting for it any more.
    this.answered.catch(() => undefined);
  }

  get stopped(): boolean {
    return this.#signal.aborted;
  }

  /** Tells `listener` how far it is and what comes next, until the returned function is called. */
  follow(listener: AskListener): () => void {
    if (this.#step !== null) listener.step(this.#step);
    if (this.#text !== '') listener.text(this.#text);
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
}

/** Whose question, by the id their device gave it. */
export interface AskKey {
  readonly tenantId: string;
  readonly userId: string;
  readonly askId: string;
}

/** An id held from before its question is read, for a stop that comes meanwhile. */
interface HeldAsk {
  readonly signal: AbortSignal;
  readonly start: (answer: (follow: AskListener) => Promise<AskRes>) => RunningAsk;
  readonly letGo: () => void;
}

/** How long a stop that came before its question is remembered. */
const STOPPED_KEPT_MS = 5 * 60_000;

const idOf = ({ tenantId, userId, askId }: AskKey): string => `${tenantId}:${userId}:${askId}`;

/** The most questions of one person answered at once, whatever device lost sight of them. */
export const RUNNING_ASKS_MAX = 3;

interface Held {
  readonly userId: string;
  readonly stop: AbortController;
  /** The question being answered; null when it could not be read. */
  readonly ask: Promise<RunningAsk | null>;
}

export class RunningAsks {
  readonly #now: () => number;
  readonly #held = new Map<string, Held>();
  readonly #stopped = new Map<string, number>();

  constructor(now: () => number) {
    this.#now = now;
  }

  /**
   * `running` when this very question is being read or answered already; `full` when the person has
   * as many being answered as they may.
   */
  hold(key: AskKey): HeldAsk | 'running' | 'full' {
    const id = idOf(key);
    if (this.#held.has(id)) return 'running';
    const theirs = [...this.#held.values()].filter(({ userId }) => userId === key.userId);
    if (theirs.length >= RUNNING_ASKS_MAX) return 'full';
    const stop = new AbortController();
    if (this.#stopped.delete(id)) stop.abort();
    let begun: (ask: RunningAsk | null) => void = () => undefined;
    const ask = new Promise<RunningAsk | null>((resolve) => (begun = resolve));
    this.#held.set(id, { userId: key.userId, stop, ask });
    const letGo = (): void => {
      begun(null);
      this.#held.delete(id);
    };
    return {
      signal: stop.signal,
      letGo,
      start: (answer) => {
        const running = new RunningAsk(stop.signal, (follow) => answer(follow).finally(letGo));
        begun(running);
        return running;
      },
    };
  }

  /** The question of this id, once it has been read; null when none is being answered. */
  async find(key: AskKey): Promise<RunningAsk | null> {
    return (await this.#held.get(idOf(key))?.ask) ?? null;
  }

  stop(key: AskKey): void {
    const now = this.#now();
    for (const [id, at] of this.#stopped) if (now - at > STOPPED_KEPT_MS) this.#stopped.delete(id);
    const id = idOf(key);
    const held = this.#held.get(id);
    if (held === undefined) this.#stopped.set(id, now);
    else held.stop.abort();
  }
}
