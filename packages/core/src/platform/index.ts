// The `platform` module (01-domain-model §6/§7): conflicts, user prefs and the owner's search words.
export * from './constants.js';
export * from './schema.js';
export * from './operations.js';
export * from './projections/conflicts.js';
export * from './projections/user-prefs.js';
export * from './projections/search-words.js';
export { PRACTICE_LATER, PRACTICE_LATER_OWN_PHONE } from './projections/practice-marks.js';
export * from './commands.js';
export * from './queries.js';
export * from './module.js';
export { DAY_LIMIT_PASSED, PLATFORM_REFUSALS } from './rules.js';
