// A circuit breaker per model (docs/ai.md). After FAILURES_TO_OPEN failures in a row the model is
// skipped for OPEN_MS; then one call is let through, and its result closes or reopens it. State is
// per server process: a restart forgets it, which costs at most a few failed calls.
export const FAILURES_TO_OPEN = 3;
export const OPEN_MS = 60_000;

interface State {
  failures: number;
  openUntil: number;
  probing: boolean;
}

export class CircuitBreakers {
  readonly #states = new Map<string, State>();

  constructor(private readonly now: () => number) {}

  #state(key: string): State {
    let state = this.#states.get(key);
    if (state === undefined) {
      state = { failures: 0, openUntil: 0, probing: false };
      this.#states.set(key, state);
    }
    return state;
  }

  /** Whether a call may go to this model now. A half-open model lets one call through at a time. */
  allow(key: string): boolean {
    const state = this.#state(key);
    if (state.failures < FAILURES_TO_OPEN) return true;
    if (this.now() < state.openUntil || state.probing) return false;
    state.probing = true;
    return true;
  }

  success(key: string): void {
    const state = this.#state(key);
    state.failures = 0;
    state.probing = false;
  }

  failure(key: string): void {
    const state = this.#state(key);
    state.failures += 1;
    state.probing = false;
    if (state.failures >= FAILURES_TO_OPEN) state.openUntil = this.now() + OPEN_MS;
  }

  /** A call that neither proved nor disproved the model (its reply was unusable): frees the probe. */
  release(key: string): void {
    this.#state(key).probing = false;
  }
}
