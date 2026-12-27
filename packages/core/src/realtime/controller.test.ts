// Realtime client controller tests (api/00 §12.3). Fake transport factories + a fake timer drive
// the whole fallback ladder with zero sockets and no sleeping (testing-guide T-1..T-3, T-6). The
// load-bearing property is FR-1146: the controller's ONLY output is `trigger()`, called on a poke
// and on connect, NEVER on a timer — so realtime can never gate or delay sync.
import { describe, expect, test } from 'vitest';

import { SYNC_BACKOFF_SCHEDULE_MS } from '../sync/backoff.js';
import { DEGRADED_WS_RETRY_MS, RealtimeController, SSE_IDLE_LIMIT_MS } from './controller.js';
import type {
  RealtimeControllerDeps,
  RealtimeTransportCallbacks,
  RealtimeTransportFactory,
  RealtimeTransportHandle,
} from './ports.js';

const POKE_FRAME = JSON.stringify({ type: 'sync.poke', payload: {} });

interface FakeConn {
  cb: RealtimeTransportCallbacks;
  closed: boolean;
}

class FakeFactory implements RealtimeTransportFactory {
  readonly opens: FakeConn[] = [];
  open(cb: RealtimeTransportCallbacks): RealtimeTransportHandle {
    const conn: FakeConn = { cb, closed: false };
    this.opens.push(conn);
    return {
      close: () => {
        conn.closed = true;
      },
    };
  }
  get count(): number {
    return this.opens.length;
  }
  get last(): FakeConn {
    const conn = this.opens.at(-1);
    if (conn === undefined) throw new Error('no connection opened');
    return conn;
  }
}

class FakeTimer {
  ms = 0;
  readonly scheduled: number[] = [];
  #timers: { at: number; fn: () => void; live: boolean }[] = [];
  schedule = (delayMs: number, fn: () => void): (() => void) => {
    this.scheduled.push(delayMs);
    const timer = { at: this.ms + delayMs, fn, live: true };
    this.#timers.push(timer);
    return () => {
      timer.live = false;
    };
  };
  advance(byMs: number): void {
    const target = this.ms + byMs;
    for (let guard = 0; guard < 100_000; guard += 1) {
      const due = this.#timers
        .filter((t) => t.live && t.at <= target)
        .sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.ms = due.at;
      due.live = false;
      this.#timers = this.#timers.filter((t) => t !== due);
      due.fn();
    }
    this.ms = target;
  }
}

/** A synchronous single-flight stub mirroring `SyncLoop.requestSync` (api/01-sync §6): a trigger
 *  while a cycle is in flight sets the rerun flag rather than starting a parallel cycle. */
class SingleFlightLoop {
  cycles = 0;
  reruns = 0;
  #busy = false;
  requestSync(): void {
    if (this.#busy) {
      this.reruns += 1;
      return;
    }
    this.#busy = true;
    this.cycles += 1;
  }
  complete(): void {
    this.#busy = false;
  }
}

function makeDeps(over: Partial<RealtimeControllerDeps> = {}): {
  deps: RealtimeControllerDeps;
  ws: FakeFactory;
  sse: FakeFactory;
  timer: FakeTimer;
  triggers: number;
  triggerCount: () => number;
} {
  const ws = new FakeFactory();
  const sse = new FakeFactory();
  const timer = new FakeTimer();
  let triggers = 0;
  const deps: RealtimeControllerDeps = {
    ws,
    sse,
    trigger: () => {
      triggers += 1;
    },
    clock: { now: () => timer.ms },
    timer: { schedule: timer.schedule },
    ...over,
  };
  return { deps, ws, sse, timer, triggers, triggerCount: () => triggers };
}

describe('RealtimeController — poke handling', () => {
  test('a sync.poke frame invokes the trigger; connect fires exactly one backfill', () => {
    const { deps, ws, triggerCount } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    ws.last.cb.onOpen();
    expect(controller.getStats().backfills).toBe(1);
    expect(triggerCount()).toBe(1); // backfill

    ws.last.cb.onMessage(POKE_FRAME);
    expect(controller.getStats().pokes).toBe(1);
    expect(triggerCount()).toBe(2); // backfill + poke
  });

  test('rapid pokes coalesce into the single-flight loop — never a parallel cycle (api/01-sync §6)', () => {
    const loop = new SingleFlightLoop();
    const { deps, ws } = makeDeps({ trigger: () => loop.requestSync() });
    const controller = new RealtimeController(deps);
    controller.start();
    ws.last.cb.onOpen(); // backfill → cycle 1 (busy)
    ws.last.cb.onMessage(POKE_FRAME);
    ws.last.cb.onMessage(POKE_FRAME);
    ws.last.cb.onMessage(POKE_FRAME);
    expect(loop.cycles).toBe(1); // one cycle, not four
    expect(loop.reruns).toBe(3); // the rapid pokes folded into rerun, no parallel loop
  });

  test('unknown type, malformed JSON, and binary frames are ignored + counted, never thrown', () => {
    const { deps, ws, triggerCount } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    ws.last.cb.onOpen();
    const triggersAfterConnect = triggerCount();

    expect(() => {
      ws.last.cb.onMessage(JSON.stringify({ type: 'server.hello', payload: {} })); // unknown type
      ws.last.cb.onMessage('{ not json');
      ws.last.cb.onMessage(new Uint8Array([1, 2, 3])); // binary
      ws.last.cb.onMessage(new ArrayBuffer(4)); // binary
    }).not.toThrow();

    const stats = controller.getStats();
    expect(stats.droppedUnknown).toBe(1);
    expect(stats.droppedMalformed).toBe(1);
    expect(stats.droppedBinary).toBe(2);
    expect(stats.pokes).toBe(0);
    expect(triggerCount()).toBe(triggersAfterConnect); // none of the junk triggered a pull
  });

  test('connect and reconnect each fire one backfill (missed pokes cost latency only)', () => {
    const { deps, ws, timer } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    ws.last.cb.onOpen(); // backfill 1
    ws.last.cb.onClose(); // drop → reconnect scheduled
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]); // reconnect fires → new ws.open
    ws.last.cb.onOpen(); // backfill 2
    expect(controller.getStats().backfills).toBe(2);
  });
});

test('a drop asks for one sync at once: a blocked device learns it without waiting for the timer', () => {
  const { deps, ws, triggerCount } = makeDeps();
  const controller = new RealtimeController(deps);
  controller.start();
  ws.last.cb.onOpen();
  const afterOpen = triggerCount();
  ws.last.cb.onClose();
  expect(triggerCount()).toBe(afterOpen + 1);
  controller.stop();
});

describe('RealtimeController — fallback ladder (api/00 §12.3)', () => {
  test('3 consecutive WS connect failures → SSE; reconnect delays follow the sync backoff (5 s, 15 s)', () => {
    const { deps, ws, sse, timer } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    expect(ws.count).toBe(1);

    ws.last.cb.onError(); // failure 1
    expect(timer.scheduled.at(-1)).toBe(SYNC_BACKOFF_SCHEDULE_MS[0]); // 5 s
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]);
    expect(ws.count).toBe(2);

    ws.last.cb.onError(); // failure 2
    expect(timer.scheduled.at(-1)).toBe(SYNC_BACKOFF_SCHEDULE_MS[1]); // 15 s
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[1]);
    expect(ws.count).toBe(3);

    ws.last.cb.onError(); // failure 3 → escalate to SSE (opened immediately)
    expect(controller.state.rung).toBe('sse');
    expect(sse.count).toBe(1);
  });

  test('3 consecutive SSE connect failures → polling-only (no active transport)', () => {
    const { deps, ws, sse, timer } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    for (let i = 0; i < 3; i += 1) {
      ws.last.cb.onError();
      if (i < 2) timer.advance(SYNC_BACKOFF_SCHEDULE_MS[i] ?? 0);
    }
    expect(controller.state.rung).toBe('sse');

    // Now fail SSE three times.
    sse.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]);
    sse.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[1]);
    sse.last.cb.onError(); // 3rd → polling
    expect(controller.state.rung).toBe('polling');
    expect(controller.state.connected).toBe(false);
  });

  test('degraded → the 5-minute WS probe promotes on success, tears down the lower rung, resets counters', () => {
    const { deps, ws, sse, timer } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    // Drive to SSE.
    ws.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]);
    ws.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[1]);
    ws.last.cb.onError();
    expect(controller.state.rung).toBe('sse');
    sse.last.cb.onOpen(); // SSE is the working lower rung
    const sseHandle = sse.last;
    const wsOpensBefore = ws.count;
    const backfillsBefore = controller.getStats().backfills;

    // The 5-minute WS recovery probe fires and connects.
    timer.advance(DEGRADED_WS_RETRY_MS);
    expect(ws.count).toBe(wsOpensBefore + 1); // a WS probe was opened
    ws.last.cb.onOpen(); // WS recovered → promote

    expect(controller.state.rung).toBe('ws');
    expect(controller.state.connected).toBe(true);
    expect(sseHandle.closed).toBe(true); // lower rung torn down
    expect(controller.getStats().backfills).toBe(backfillsBefore + 1); // promotion is a (re)connect
  });
  test('reports every rung change (WS→SSE→polling→WS) and survives a throwing listener', () => {
    const rungs: string[] = [];
    const { deps, ws, sse, timer } = makeDeps({
      onRungChange: (rung) => {
        rungs.push(rung);
        throw new Error('listener failure');
      },
    });
    const controller = new RealtimeController(deps);
    controller.start();
    for (const fail of [ws, ws, ws, sse, sse, sse]) {
      fail.last.cb.onError();
      timer.advance(SYNC_BACKOFF_SCHEDULE_MS[1]);
    }
    expect(controller.state.rung).toBe('polling');

    timer.advance(DEGRADED_WS_RETRY_MS);
    ws.last.cb.onOpen(); // the recovery probe connects

    expect(rungs).toEqual(['sse', 'polling', 'ws']);
    expect(controller.state.connected).toBe(true);
  });
});

describe('RealtimeController — idle watchdog on the SSE leg', () => {
  /** Walk the ladder to SSE and open it. */
  function onSse() {
    const made = makeDeps();
    const controller = new RealtimeController(made.deps);
    controller.start();
    made.ws.last.cb.onError();
    made.timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]);
    made.ws.last.cb.onError();
    made.timer.advance(SYNC_BACKOFF_SCHEDULE_MS[1]);
    made.ws.last.cb.onError();
    made.sse.last.cb.onOpen();
    return { ...made, controller };
  }

  test('a stream that goes silent while open is closed and reconnected like a drop', () => {
    const { controller, sse, timer } = onSse();
    expect(controller.state).toEqual({ rung: 'sse', connected: true });
    const stream = sse.last;

    timer.advance(SSE_IDLE_LIMIT_MS - 1);
    expect(stream.closed).toBe(false);
    timer.advance(1);
    // The server stopped answering but kept the stream open: the device stops believing it.
    expect(stream.closed).toBe(true);
    expect(controller.state.connected).toBe(false);
    expect(controller.state.rung).toBe('sse');
    // Back through the drop's backoff, on the same rung.
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]);
    expect(sse.count).toBe(2);
    expect(controller.getStats().sseConnectFailures).toBe(0);
    controller.stop();
  });

  test('heartbeats and pokes keep a quiet stream open', () => {
    const { controller, sse, timer } = onSse();
    const stream = sse.last;
    for (let beat = 0; beat < 10; beat += 1) {
      timer.advance(25_000);
      stream.cb.onHeartbeat();
    }
    timer.advance(25_000);
    stream.cb.onMessage(POKE_FRAME);
    timer.advance(SSE_IDLE_LIMIT_MS - 1);
    expect(stream.closed).toBe(false);
    expect(controller.state.connected).toBe(true);
    controller.stop();
  });

  test('the WebSocket leg, whose keepalive a script never sees, has no watchdog', () => {
    const { deps, ws, timer } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    ws.last.cb.onOpen();
    timer.advance(SSE_IDLE_LIMIT_MS * 10);
    expect(ws.last.closed).toBe(false);
    expect(controller.state.connected).toBe(true);
    controller.stop();
  });

  test('a stopped controller leaves no watchdog behind', () => {
    const { controller, sse, timer, triggerCount } = onSse();
    controller.stop();
    const triggers = triggerCount();
    timer.advance(SSE_IDLE_LIMIT_MS * 4);
    expect(sse.count).toBe(1);
    expect(triggerCount()).toBe(triggers);
  });
});

describe('RealtimeController — FR-1146: realtime never gates sync', () => {
  test('in polling (both transports down), NO controller timer ever fires a trigger', () => {
    const { deps, ws, sse, timer, triggerCount } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();

    // Drive WS→SSE→polling with every attempt failing.
    ws.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]);
    ws.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[1]);
    ws.last.cb.onError(); // → sse
    sse.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[0]);
    sse.last.cb.onError();
    timer.advance(SYNC_BACKOFF_SCHEDULE_MS[1]);
    sse.last.cb.onError(); // → polling
    expect(controller.state.rung).toBe('polling');

    const triggersAtPolling = triggerCount();
    // Advance through MANY 5-minute WS-recovery cycles, each probe failing to connect.
    for (let i = 0; i < 12; i += 1) {
      timer.advance(DEGRADED_WS_RETRY_MS);
      // The recovery probe (a WS open) fails to connect — no onOpen, so no backfill trigger.
      const probe = ws.last;
      probe.cb.onError();
    }
    // The controller owns NO pull cadence: not one trigger fired from a timer. Only a genuine
    // connect (which never happened here) would — the 60 s periodic sync trigger does the polling.
    expect(triggerCount()).toBe(triggersAtPolling);
  });
});

describe('RealtimeController — a platform with no WebSocket (a browser)', () => {
  test('starts on SSE at once and never schedules a WS retry while SSE holds', () => {
    const { deps, sse, timer, triggerCount } = makeDeps({ ws: null });
    const controller = new RealtimeController(deps);
    controller.start();
    expect(controller.state.rung).toBe('sse');
    expect(sse.count).toBe(1);
    sse.last.cb.onOpen();
    expect(triggerCount()).toBe(1);
    sse.last.cb.onMessage(POKE_FRAME);
    expect(triggerCount()).toBe(2);
    // Fifteen minutes of a live stream, its heartbeat arriving every 25 s.
    for (let ms = 0; ms < DEGRADED_WS_RETRY_MS * 3; ms += 25_000) {
      timer.advance(25_000);
      sse.last.cb.onHeartbeat();
    }
    expect(timer.scheduled).not.toContain(DEGRADED_WS_RETRY_MS);
    expect(sse.count).toBe(1);
  });

  test('from polling it tries SSE again every 5 minutes and comes back on it', () => {
    const { deps, sse, timer } = makeDeps({ ws: null });
    const controller = new RealtimeController(deps);
    controller.start();
    for (let i = 0; i < 3; i += 1) {
      sse.last.cb.onError();
      if (i < 2) timer.advance(SYNC_BACKOFF_SCHEDULE_MS[i] as number);
    }
    expect(controller.state.rung).toBe('polling');
    const opened = sse.count;
    timer.advance(DEGRADED_WS_RETRY_MS);
    expect(sse.count).toBe(opened + 1);
    sse.last.cb.onOpen();
    expect(controller.state).toEqual({ rung: 'sse', connected: true });
  });
});

describe('RealtimeController — the server answers again after a dead line', () => {
  test('connects now instead of at the end of the backoff, back at the top rung', () => {
    const { deps, ws, sse, timer } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.start();
    for (const wait of [SYNC_BACKOFF_SCHEDULE_MS[0], SYNC_BACKOFF_SCHEDULE_MS[1], 0]) {
      ws.last.cb.onError();
      timer.advance(wait);
    }
    for (const wait of [SYNC_BACKOFF_SCHEDULE_MS[0], SYNC_BACKOFF_SCHEDULE_MS[1], 0]) {
      sse.last.cb.onError();
      timer.advance(wait);
    }
    expect(controller.state).toEqual({ rung: 'polling', connected: false });

    const before = ws.count;
    controller.reconnect();
    expect(ws.count).toBe(before + 1);
    // One already under way is left to finish.
    controller.reconnect();
    expect(ws.count).toBe(before + 1);
    ws.last.cb.onOpen();
    expect(controller.state).toEqual({ rung: 'ws', connected: true });
    controller.stop();
  });

  test('replaces an open WS, which may have died unnoticed, and leaves an open SSE leg', () => {
    const { deps, ws } = makeDeps();
    const controller = new RealtimeController(deps);
    controller.reconnect();
    expect(ws.count).toBe(0); // not started
    controller.start();
    const first = ws.last;
    first.cb.onOpen();
    controller.reconnect();
    expect(first.closed).toBe(true);
    expect(ws.count).toBe(2);
    controller.stop();
    controller.reconnect();
    expect(ws.count).toBe(2);

    const web = makeDeps({ ws: null });
    const onSse = new RealtimeController(web.deps);
    onSse.start();
    web.sse.last.cb.onOpen();
    onSse.reconnect();
    expect(web.sse.count).toBe(1);
    onSse.stop();
  });
});
