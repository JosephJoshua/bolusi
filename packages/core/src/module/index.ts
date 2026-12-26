// @bolusi/core module contract (04-module-contract §1/§3/§4): `defineModule` + manifest validation,
// the operation registry (§3), module registration and the 02 §3.2 startup-failure assembly, and
// the factory that wires a build's modules into the command + query runtimes.
//
// This is the contract every module implements. The `notes` reference module (task 25) is its first
// consumer; the fixture module in `@bolusi/test-support` keeps the mechanism itself under test
// (02 §9.3).
export {
  defineModule,
  ModuleDefinitionError,
  type AnyCommandDeclaration,
  type AnyQueryDeclaration,
  // 01 §8.1's conflict declaration (extends 04 §3) — the server's Rule-1 detection reads it, so it
  // must cross the package boundary as a type.
  type ConflictDeclaration,
  type ConflictSeverity,
  type ModuleDefinition,
  type ModuleManifest,
  type ModuleMigration,
  type ModuleProjections,
  type OperationAudit,
  type OperationAuditField,
  type OperationDeclaration,
  // 01 §6's envelope scope (`storeId: null` = tenant-scoped).
  type OperationScope,
  // 04 §3's (type, schemaVersion) → retained payload schema lookup. Crosses the boundary because
  // the SERVER's push-time schema step (05 §8) is its caller — one implementation, not a per-app
  // re-derivation of which schema validates which version (CLAUDE.md §2.8).
  payloadSchemaFor,
} from './define-module.js';

export { checkOpType, type OpTypeRejection } from './op-type.js';

export {
  entityUnit,
  findUnits,
  ledSpan,
  sameCommand,
  type Led,
  type LedSpan,
  type OperationUnit,
  type UnitSpan,
} from './op-units.js';

export {
  approvalPinRefusal,
  defineRefusals,
  needsApprovalPin,
  refusalKeyOf,
  isUnheard,
  knownFrom,
  refuseUnlessHappened,
  refuseUnlessLeftUnheard,
  refuseUnlessUnheard,
  RuleRefusal,
  type OpRule,
  type OpRuleContext,
  type Refusals,
} from './op-rules.js';

export { isStrictSchema, STRICTNESS_PROBE_KEY } from './strict-schema.js';

export {
  applyModuleMigrations,
  ModuleRegistryError,
  registerModules,
  type AnyModuleDefinition,
  type ModuleRegistry,
  type OperationRegistry,
  worksIn,
} from './registry.js';

export { createModuleRuntime, type ModuleRuntime, type ModuleRuntimeOptions } from './runtime.js';

export {
  askingDecision,
  bindModulePort,
  DECISION_NEEDS_PIN,
  type DecisionAbout,
  type DecisionPrompt,
  retryAfterDecision,
  type CommandFrom,
  type CommandName,
  type ModuleOperations,
  type ModulePort,
  type QueryName,
} from './port.js';
