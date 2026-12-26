// @bolusi/core auth-client runtime (api/02-auth §4/§6) — the platform-free client half of the
// identity control plane: enrollment flow, device-key ports, offline PIN verify + the lockout
// machine, the switcher/session lifecycle, idle lock, PIN set/change/reset, bundle persistence, and
// the verifier-POST queue. Every effect is behind an injected port (ports.ts + runtime/ports.ts), so
// the whole surface runs headless on Node from fakes.
export * from './constants.js';
export * from './verifier.js';
export * from './ports.js';
export * from './repo.js';
export { readVisitedPeople, VISITED_PEOPLE_TABLE } from './visited-people.js';
export * from './lockout.js';
export * from './operations.js';
export * from './schema.js';
export * from './projections/sessions.js';
export * from './projections/lockout-events.js';
export * from './projections/permission-denials.js';
export * from './queries.js';
export * from './module.js';
export * from './bundle-apply.js';
export * from './pin-verify.js';
export * from './pin-flows.js';
export * from './session.js';
export * from './work-store.js';
export * from './enrollment.js';
export * from './device-setup.js';
export * from './carry-over.js';
export * from './staff.js';
