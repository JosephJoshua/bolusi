// The client sync loop (api/01-sync §5–§7; machine 03-state-machines §10; staleness 03 §8).
//
// Explicit named exports, matching `projection/` and `oplog/` rather than the blanket `export *` of
// `auth/`: the internals below (raw-SQL row shapes, the batch helpers) are implementation, and a
// blanket re-export is how a private shape becomes someone's dependency without anyone deciding it.
export { ANCHOR_SLIP_MS, AnchoredClock, type ElapsedPort } from './anchored-clock.js';
export {
  SYNC_BACKOFF_SCHEDULE_MS,
  SYNC_UNREACHED_DELAY_CAP_MS,
  syncBackoffDelayMs,
} from './backoff.js';
export {
  assertDeviceClockTrusted,
  CLOCK_AHEAD_MARGIN_MS,
  CLOCK_BEHIND_MARGIN_MS,
  clockSetBack,
  isAheadOfServer,
  isDeviceClockAhead,
  isDeviceClockBehind,
  notBeforeServer,
  type ClockReading,
} from './clock-guard.js';
export { readDeviceRegistry, replaceDeviceRegistry, type DeviceRegistryEntry } from './devices.js';
export { SYNC_LOOP_MACHINE, type SyncLoopEvent, type SyncLoopState } from './loop-machine.js';
export {
  BUNDLE_REFRESH_INTERVAL_MS,
  DEVICE_UNRECOGNISED_AFTER,
  DEVICE_UNRECOGNISED_REASON,
  DEVICE_REVOKED_REASON,
  SyncLoop,
  type SyncCycleStats,
  type SyncLoopOptions,
  type SyncTriggerReason,
} from './loop.js';
export {
  DEVICE_REVOKED_ERROR_CODE,
  TOKEN_INVALID_ERROR_CODE,
  SyncTransportError,
  type BundleRefreshOutcome,
  type BundleRefreshPort,
  type CancelTimer,
  type QuarantineReason,
  type SyncSurfacePort,
  type SyncSurfacing,
  type SyncTransportPort,
  type TimerPort,
} from './ports.js';
export {
  APP_UPDATE_REQUIRED_ERROR_CODE,
  AppUpdateRequiredError,
  parsePullResponse,
  runPullPhase,
  type PullPhaseDeps,
  type PullPhaseResult,
  type PullReadScope,
  type PulledBatch,
} from './pull.js';
export { requeueOwnChanges, type RequeueDeps, type RequeueResult } from './restored.js';
export {
  readPushBatch,
  rejectionLabelKey,
  runPushPhase,
  type PushPhaseDeps,
  type PushPhaseResult,
  type PushSettled,
  type UnitOf,
} from './push.js';
export {
  insertQuarantinedOp,
  QUARANTINE_LABEL_KEY,
  readQuarantinedOps,
  reconstructQuarantinedOp,
  verifyPulledOp,
  type PulledOpVerification,
  type QuarantinedOp,
} from './quarantine.js';
export {
  pendingMediaCount,
  pendingOperationCount,
  readSyncState,
  resetSyncStateForNewDevice,
  writeSyncState,
  type SyncState,
  type PullBackfill,
  type SyncStatePatch,
} from './state.js';
export {
  STALENESS_STALE_MS,
  STALENESS_WARNING_MS,
  stalenessAgeMs,
  stalenessLevel,
  type StalenessInput,
  type StalenessLevel,
} from './staleness.js';
export {
  readPermissionsOf,
  readSetChange,
  readSetOf,
  typesReadWith,
  type ReadScopeRegistry,
  storeRecordTypes,
  visitTypes,
  type VisitScopeRegistry,
} from './read-scope.js';
export {
  limitUsesOfOps,
  readLimitUses,
  recordLimitUse,
  replaceHeardLimitUses,
  usesOfDay,
} from './limit-uses.js';
export { PAID_ELSEWHERE_TABLE, readPaidElsewhere, replacePaidElsewhere } from './paid-elsewhere.js';
export { purgePulledOps, type PurgeDeps, type PurgedRecord } from './read-purge.js';
export { clearHeldText, DeviceReads, HELD_TEXT_KEPT_MS, isClearedOp } from './device-reads.js';
export {
  dropPersonStoreTables,
  PersonStore,
  projectionTableReads,
  type PersonPullOutcome,
  type PersonPullPort,
  type PersonStoreDeps,
  type PersonStoreOptions,
} from './person-store.js';
export {
  CopyGoneError,
  CopyMismatchError,
  runCopyPhase,
  type CopyPhaseDeps,
  type CopyPhaseResult,
  type CopyProgress,
  type CopyStorePort,
  type CopyTransportPort,
} from './copy.js';
