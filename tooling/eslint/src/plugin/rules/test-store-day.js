// bolusi/test-store-day — a test's "today" is the store's (WIT, UTC+9), as it is everywhere else.
//
// `new Date()` read with UTC getters (`Date.UTC(now.getUTCFullYear(), …)`) or sliced from
// `toISOString()` gives the UTC date, which is the store's yesterday from 15:00 UTC until midnight.
// Tests built that way passed every morning and failed CI runs in the evening. The store clock
// helpers in @bolusi/schemas count the day the way the app does; a fixed instant is `new Date(ms)`.
// Source files are covered by `bolusi/store-clock` (Date's local getters); a test may still use
// UTC getters on an instant it moved by the store offset itself.

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: "Reads a test's today from the store clock, not from `new Date()`." },
    schema: [],
    messages: {
      now: "Take now as Date.now() and its day from the store clock (storeDayBounds, storeDayOf or storeClock from @bolusi/schemas): `new Date()`'s UTC date is the store's yesterday after 15:00 UTC.",
    },
  },
  create(context) {
    return {
      NewExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'Date' &&
          node.arguments.length === 0
        ) {
          context.report({ node, messageId: 'now' });
        }
      },
    };
  },
};
