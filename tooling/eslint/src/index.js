// Shared TypeScript rules plus checks for data integrity, platform boundaries and localization.
import tseslint from 'typescript-eslint';
import bolusi from './plugin/index.js';
export { bolusi };
const LOCATION_FLOAT_CARVE_OUT = {
  allowFloatFiles: ['packages/schemas/src/envelope.ts'],
  allowFloatProps: ['lat', 'lng', 'accuracyMeters'],
};
/** Raw react-native text skips the font-scale remount (packages/ui/src/text.tsx). */
const FONT_SCALED_TEXT = {
  name: 'react-native',
  importNames: ['Text', 'TextInput'],
  allowTypeImports: true,
  message:
    'Use Text from @bolusi/ui (and its TextInput field), so text redraws at a new system font size.',
};
// A day on a screen is said as people say it ("Hari ini", "Kemarin", "14 Des") through formatDay.
// The full 14/12/2026 is for papers, sheets and messages, through screen-kit/paper-dates.ts.
const PLAIN_DAYS = {
  name: '@bolusi/i18n',
  importNames: ['formatDate', 'formatDateTime'],
  message:
    'Screens say a day with formatDay / formatDayTime (or the InText forms inside a sentence). A printed paper, sheet or message uses paperDate from screen-kit/paper-dates.',
};
export default tseslint.config(
  {
    name: 'bolusi/ignores',
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.expo/**',
      '**/coverage/**',
      '**/android/**',
      '**/ios/**',
      '**/.claude/**',
      'apps/desktop/release/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    name: 'bolusi/base',
    plugins: { bolusi },
    rules: {
      'bolusi/no-op-table-update': 'error',
      'bolusi/no-media-column-update': 'error',
      'bolusi/no-legacy-upload-api': 'error',
      'bolusi/boundaries': 'error',
      'bolusi/permission-module-prefix': 'error',
      'bolusi/react-only-in-tsx': 'error',
      'bolusi/scroll-in-effect': 'error',
      'bolusi/desktop-processes': 'error',
      'bolusi/no-excuse-comments': 'error',
      'bolusi/runtime-emission-allowlist': [
        'error',
        {
          sanctionedTypes: [
            'auth.user_switched',
            'auth.session_ended',
            'auth.permission_denied',
            'auth.pin_locked_out',
            'auth.device_enrolled',
            'auth.device_changes_transferred',
          ],
          allowFiles: [
            'packages/core/src/runtime/execute.ts',
            'packages/core/test/oplog/_fixtures.ts',
            'packages/core/test/oplog/append.test.ts',
            'packages/core/test/oplog/chain.test.ts',
            'packages/core/test/oplog/tamper-fixtures.test.ts',
            'packages/db-client/test/op-store.test.ts',
          ],
        },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    name: 'bolusi/canonical-json-in-appliers',
    // Every module file: the rule fires only in one that holds appliers (applier.ts, or one naming
    // an applier type), so an applier beside its op declarations is covered too.
    files: ['packages/modules/src/**/*.ts', 'packages/modules/src/**/*.tsx'],
    rules: { 'bolusi/canonical-json-in-appliers': 'error' },
  },
  {
    name: 'bolusi/no-cut-text',
    files: [
      'packages/ui-web/src/**/*.tsx',
      'packages/modules/src/**/desktop/**/*.tsx',
      'apps/desktop/src/**/*.tsx',
      'apps/web/src/**/*.tsx',
    ],
    ignores: ['packages/ui-web/src/components/OverflowText.tsx'],
    rules: { 'bolusi/no-cut-text': 'error' },
  },
  {
    name: 'bolusi/single-choice-control',
    files: ['packages/modules/src/**/*.tsx', 'apps/mobile/src/**/*.tsx', 'apps/mobile/App.tsx'],
    rules: { 'bolusi/single-choice-control': 'error' },
  },
  {
    name: 'bolusi/even-chips',
    files: ['packages/modules/src/**/desktop/**/*.tsx'],
    rules: { 'bolusi/even-chips': 'error' },
  },
  {
    name: 'bolusi/commands-in-hooks',
    files: [
      'packages/modules/src/**/screens/**/*.{ts,tsx}',
      'packages/modules/src/**/desktop/**/*.{ts,tsx}',
    ],
    rules: { 'bolusi/commands-in-hooks': 'error' },
  },
  {
    name: 'bolusi/no-row-divider',
    files: ['packages/modules/src/**/*.tsx', 'apps/mobile/src/**/*.tsx', 'apps/mobile/App.tsx'],
    ignores: ['packages/modules/src/**/desktop/**'],
    rules: { 'bolusi/no-row-divider': 'error' },
  },
  {
    name: 'bolusi/hidden-in-place',
    files: [
      'packages/modules/src/**/*.tsx',
      'packages/ui/src/**/*.tsx',
      'apps/mobile/src/**/*.tsx',
      'apps/mobile/App.tsx',
    ],
    // `Shown` itself.
    ignores: ['packages/modules/src/**/desktop/**', 'packages/ui/src/back.tsx'],
    rules: { 'bolusi/hidden-in-place': 'error' },
  },
  {
    name: 'bolusi/no-text-in-view',
    files: ['apps/mobile/**/*.tsx', 'packages/ui/src/**/*.tsx', 'packages/modules/src/**/*.tsx'],
    rules: { 'bolusi/no-text-in-view': 'error' },
  },
  {
    name: 'bolusi/numeric-token',
    files: [
      'packages/modules/src/**/*.tsx',
      'apps/mobile/src/**/*.tsx',
      'packages/ui/src/**/*.tsx',
    ],
    rules: { 'bolusi/numeric-token': 'error' },
  },
  {
    name: 'bolusi/handler-purity',
    files: [
      'packages/modules/src/**/*.{commands,queries,handlers}.{ts,tsx}',
      'packages/modules/src/**/{commands,queries,handlers}.ts',
    ],
    rules: {
      'bolusi/no-clock-in-handlers': 'error',
    },
  },
  {
    name: 'bolusi/refusals-in-rules',
    files: ['packages/modules/src/**/{commands,*.commands}.ts', 'packages/core/src/**/commands.ts'],
    rules: {
      'bolusi/refusals-in-rules': 'error',
    },
  },
  {
    // The offline core also runs in a browser's worker and in the phone app, where Node's globals do
    // not exist. The PC's own adapters may use them.
    name: 'bolusi/no-node-globals',
    files: [
      'packages/{core,db-client,device,i18n,modules,schemas}/src/**/*.{ts,tsx}',
      'apps/desktop/src/core/**/*.ts',
      'apps/web/src/**/*.{ts,tsx}',
    ],
    ignores: [
      'apps/desktop/src/core/{crypto,entry,node-platform}.ts',
      '**/*.test.{ts,tsx}',
      '**/test/**',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['Buffer', 'process', 'global', 'setImmediate', 'clearImmediate', '__dirname'].map(
          (name) => ({
            name,
            message:
              'This code also runs in a browser and on phones, which have no Node globals. For bytes use @bolusi/core (base64ToBytes, bytesToBase64, utf8ToBytes).',
          }),
        ),
      ],
    },
  },
  {
    name: 'bolusi/cjs-configs',
    files: ['**/*.cjs'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    name: 'bolusi/rule-fixture-exemption',
    files: ['tooling/eslint/src/plugin/rules/*.test.js'],
    rules: {
      'bolusi/no-op-table-update': 'off',
      'bolusi/no-media-column-update': 'off',
      'bolusi/no-legacy-upload-api': 'off',
      'bolusi/boundaries': 'off',
    },
  },
  {
    name: 'bolusi/permission-registry-fixture-exemption',
    files: ['packages/core/test/authz/registry.test.ts'],
    rules: {
      'bolusi/permission-module-prefix': 'off',
    },
  },
  {
    name: 'bolusi/op-log-enforcement-allowlist',
    files: [
      'packages/db-server/migrations/0003_operations.ts',
      'packages/db-server/test/append-only.test.ts',
      'apps/server/test/integration/oplog/sec-oplog-07.test.ts',
      // These take the log back to a backup, as losing the server does.
      'apps/server/test/integration/sync/restored-server.test.ts',
      'packages/core/test/sync/restored.test.ts',
    ],
    rules: {
      'bolusi/no-op-table-update': [
        'error',
        {
          allowFiles: [
            'packages/db-server/migrations/0003_operations.ts',
            'packages/db-server/test/append-only.test.ts',
            'apps/server/test/integration/oplog/sec-oplog-07.test.ts',
            // These take the log back to a backup, as losing the server does.
            'apps/server/test/integration/sync/restored-server.test.ts',
            'packages/core/test/sync/restored.test.ts',
          ],
        },
      ],
    },
  },
  {
    name: 'bolusi/oplog-client-bookkeeping-allowlist',
    files: ['packages/core/src/oplog/bookkeeping.ts'],
    rules: {
      'bolusi/no-op-table-update': [
        'error',
        {
          allowFiles: ['packages/core/src/oplog/bookkeeping.ts'],
          allowColumns: [
            'syncStatus',
            'syncedAt',
            'rejectionCode',
            'rejectionReason',
            'rejectionHandledAt',
          ],
        },
      ],
    },
  },
  {
    // Re-enrolment re-signs the old registration's UNSYNCED ops under the new device, keeping their
    // ids: each never-accepted row is replaced, in one transaction with the audit op that records it.
    // Synced history is never touched (the query only reads sync_status = 'local').
    name: 'bolusi/oplog-carry-over-allowlist',
    files: ['packages/core/src/auth/carry-over.ts'],
    rules: {
      'bolusi/no-op-table-update': [
        'error',
        { allowFiles: ['packages/core/src/auth/carry-over.ts'] },
      ],
    },
  },
  {
    // Permission-scoped sync drops PULLED ops a device may no longer read (another device's
    // history, held only as a copy) and re-folds their records. The device's own ops, which its
    // signing chain runs through, are never touched (the query requires arrival_seq IS NOT NULL).
    // The server's log stays append-only.
    name: 'bolusi/oplog-read-purge-allowlist',
    files: ['packages/core/src/sync/read-purge.ts'],
    rules: {
      'bolusi/no-op-table-update': [
        'error',
        { allowFiles: ['packages/core/src/sync/read-purge.ts'] },
      ],
    },
  },
  {
    // A new device set up from a ready copy (sync/copy.ts) that has to start over drops the PULLED
    // rows the copy put in (arrival_seq IS NOT NULL) before downloading it again, and the background
    // check of the copied op log reseals a copied row's signed text compressed or moves a row that
    // fails the pull's checks to the quarantine. The device's own ops are never touched.
    name: 'bolusi/oplog-ready-copy-allowlist',
    files: ['packages/db-client/src/copy.ts'],
    rules: {
      'bolusi/no-op-table-update': ['error', { allowFiles: ['packages/db-client/src/copy.ts'] }],
    },
  },
  {
    // Least-privilege sync: once sent, the device's own changes of types it may not read keep
    // only their chain links (id, hash, signature, seq); the signed text is cleared, and put back
    // from the server if the device may read the type again. Nothing else in a row changes.
    name: 'bolusi/oplog-held-text-allowlist',
    files: ['packages/core/src/sync/device-reads.ts'],
    rules: {
      'bolusi/no-op-table-update': [
        'error',
        { allowFiles: ['packages/core/src/sync/device-reads.ts'] },
      ],
    },
  },
  {
    name: 'bolusi/money',
    files: ['packages/schemas/src/**/*.{ts,tsx}', 'packages/modules/src/**/*.{ts,tsx}'],
    rules: {
      'bolusi/no-float-money': ['error', { numericLiterals: false, ...LOCATION_FLOAT_CARVE_OUT }],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'zod',
              allowImportNames: ['z'],
              message:
                'Import only `z` from zod in schema code — `import { float64 } from "zod"` bypasses bolusi/no-float-money (08 §5.2). Use z.int() / z.number().int().',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'bolusi/money-schema-files',
    files: [
      'packages/schemas/src/**/*.{ts,tsx}',
      'packages/modules/src/**/*.schema.{ts,tsx}',
      'packages/modules/src/**/{schema,schemas,ops,operations,commands,queries}.ts',
    ],
    rules: {
      'bolusi/no-float-money': ['error', { numericLiterals: true, ...LOCATION_FLOAT_CARVE_OUT }],
    },
  },
  {
    name: 'bolusi/i18n-strings',
    files: [
      'apps/mobile/**/*.{ts,tsx,js,jsx}',
      'packages/modules/src/**/screens/**/*.{ts,tsx}',
      'packages/ui/src/**/*.{ts,tsx}',
      'apps/desktop/src/**/*.{ts,tsx}',
      'packages/modules/src/**/desktop/**/*.{ts,tsx}',
      'packages/ui-web/src/**/*.{ts,tsx}',
    ],
    ignores: ['packages/ui/src/**/*.test.{ts,tsx}', 'packages/ui-web/src/**/*.test.{ts,tsx}'],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      'bolusi/no-hardcoded-strings': 'error',
    },
  },
  {
    name: 'bolusi/no-direct-intl',
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    ignores: ['packages/i18n/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.object.name='Intl']",
          message:
            'Do not construct Intl formatters outside packages/i18n — use the @bolusi/i18n formatters.',
        },
        {
          selector: "CallExpression[callee.object.name='Intl']",
          message:
            'Do not call Intl directly outside packages/i18n — use the @bolusi/i18n formatters.',
        },
        {
          // One rule for a list with its record's pane: a page's own breakpoint drifts from the rest.
          selector: 'Literal[value=/animate-pane-[i]n|grid-cols-\\[minmax\\(0,1fr\\)_clam[p]/]',
          message:
            'A list-and-pane layout uses `listPaneGrid` and `LIST_PANE` from @bolusi/ui-web, not its own classes.',
        },
        {
          // An overlay under the body itself would stay on screen over the PC's lock.
          selector:
            "JSXOpeningElement[name.property.name='Portal']:not(:has(JSXAttribute[name.name='container']))",
          message: 'A portal passes `container={usePortalHost()}`, so the lock screen hides it.',
        },
        {
          selector:
            "CallExpression[callee.name='createPortal'] > MemberExpression[property.name='body']",
          message:
            'A portal goes in `usePortalHost() ?? document.body`, so the lock screen hides it.',
        },
      ],
    },
  },
  {
    // Calendar days and clock times are the store's (WIT), whatever time zone a device's clock is
    // set to: `Date`'s local getters and setters follow the device instead, and a PC left on WIB
    // showed clock-ins two hours early beside late minutes counted in WIT.
    name: 'bolusi/store-clock',
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    ignores: ['**/*.test.{ts,tsx,js}', '**/test/**', '**/e2e/**', '**/e2e-web/**', 'tooling/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...[
          'getFullYear',
          'getMonth',
          'getDate',
          'getDay',
          'getHours',
          'getMinutes',
          'getTimezoneOffset',
          'setFullYear',
          'setMonth',
          'setDate',
          'setHours',
          'setMinutes',
          'toLocaleDateString',
          'toLocaleTimeString',
        ].map((property) => ({
          property,
          message:
            'Read and build dates on the store clock: storeClock, storeTime, storeDayBounds or storeDayOf from @bolusi/schemas (UTC getters only on an instant already moved by the store offset).',
        })),
      ],
    },
  },
  {
    // Nothing reaches a customer's WhatsApp or a share sheet from Latihan (shared/outside.ts).
    name: 'bolusi/open-through-seam',
    files: [
      'packages/modules/src/**/*.{ts,tsx}',
      'packages/device/src/**/*.{ts,tsx}',
      'apps/mobile/**/*.{ts,tsx}',
      'apps/desktop/src/renderer/**/*.{ts,tsx}',
    ],
    ignores: [
      'packages/modules/src/screen-kit/**/open-link.{ts,tsx}',
      // The made-up store itself; practice replaces the printing that opens a window.
      'packages/modules/src/repair/demo.tsx',
      // The phone's own notification settings.
      'apps/mobile/src/push/notification-settings.ts',
      '**/*.test.{ts,tsx}',
      '**/test/**',
      '**/e2e-web/**',
    ],
    rules: { 'bolusi/open-through-seam': 'error' },
  },
  {
    // Where `bolusi/store-clock` does not reach: a test's today comes from the store clock too.
    name: 'bolusi/test-store-day',
    files: ['**/*.test.{ts,tsx,js}', '**/test/**', '**/e2e/**', '**/e2e-web/**'],
    ignores: ['tooling/**'],
    rules: { 'bolusi/test-store-day': 'error' },
  },
  {
    // A PC screenshot rides out Chromium's one-off frame copy failure under xvfb (e2e/shoot.ts).
    name: 'bolusi/e2e-shoot',
    files: ['apps/desktop/e2e/**/*.ts'],
    ignores: ['apps/desktop/e2e/shoot.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'screenshot',
          message: 'Take PC screenshots with shoot(page, options) from e2e/shoot.ts.',
        },
      ],
    },
  },
  {
    name: 'bolusi/app-typed',
    files: [
      'apps/server/src/**/*.ts',
      'apps/mobile/src/**/*.ts',
      'apps/mobile/src/**/*.tsx',
      'apps/desktop/src/**/*.ts',
      'apps/desktop/src/**/*.tsx',
    ],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    languageOptions: {
      parserOptions: { projectService: true },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
  {
    // A live system font size change remounts only the text nodes, through @bolusi/ui's wrappers
    // (packages/ui/src/text.tsx). A raw react-native Text keeps drawing at the old size.
    name: 'bolusi/font-scaled-text',
    files: [
      'apps/mobile/**/*.{ts,tsx}',
      'packages/modules/src/**/*.{ts,tsx}',
      'packages/ui/src/**/*.{ts,tsx}',
    ],
    ignores: ['packages/ui/src/text.tsx', '**/*.test.{ts,tsx}', '**/test/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [FONT_SCALED_TEXT, PLAIN_DAYS],
        },
      ],
    },
  },
  {
    // Every PC list searches, filters, sorts, pages and hides columns the same way, through
    // TableFrame and its facets (screen-kit/desktop/table.tsx). A screen wiring the raw table,
    // pager, column chooser or filter popovers itself would drift from the others.
    name: 'bolusi/shared-table',
    files: ['packages/modules/src/**/*.{ts,tsx}', 'apps/desktop/src/**/*.{ts,tsx}'],
    ignores: [
      'packages/modules/src/screen-kit/desktop/table.tsx',
      '**/*.test.{ts,tsx}',
      '**/test/**',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            // Restated: this rule's options replace the font block's for the files both cover.
            FONT_SCALED_TEXT,
            PLAIN_DAYS,
            {
              name: '@bolusi/ui-web',
              importNames: [
                'DataTable',
                'Pagination',
                'ColumnsMenu',
                'OptionsFilter',
                'DayRangeFilter',
              ],
              allowTypeImports: true,
              message:
                'Lists use TableFrame, ChoiceFacet and DayFacet from screen-kit/desktop/table, so every table searches, filters, sorts and pages alike.',
            },
          ],
        },
      ],
    },
  },
  {
    // The one place the full date is formatted, for papers, sheets and messages.
    name: 'bolusi/paper-dates',
    files: ['packages/modules/src/screen-kit/paper-dates.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { paths: [FONT_SCALED_TEXT] }],
    },
  },
  {
    // An op the server writes itself is flagged and followed up like a pushed one, which
    // sync/server-writes.ts does; appending one directly would skip both.
    name: 'bolusi/server-writes',
    files: ['apps/server/src/**/*.ts'],
    ignores: [
      'apps/server/src/oplog/**',
      'apps/server/src/sync/server-writes.ts',
      'apps/server/src/sync/system-writes.ts',
      'apps/server/src/sync/conflict-detection.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/oplog/system-op.js', '**/oplog/index.js'],
              importNames: ['appendSystemOp'],
              message:
                'Record server ops through writeAsServer (sync/server-writes.ts), so conflict detection and the follow-ups run on them.',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'bolusi/oplog-no-http',
    files: ['apps/server/src/oplog/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'hono',
              message:
                'src/oplog is HTTP-free (task 07): the pipeline is in-process; HTTP wiring is task 16.',
            },
            {
              name: '@hono/node-server',
              message: 'src/oplog is HTTP-free (task 07): no server/transport in the pipeline.',
            },
            {
              name: '@hono/zod-validator',
              message:
                'src/oplog is HTTP-free (task 07): request validation belongs to the route (task 16).',
            },
            {
              name: 'ws',
              message: 'src/oplog is HTTP-free (task 07): no sockets in the pipeline.',
            },
            {
              name: 'node:http',
              message: 'src/oplog is HTTP-free (task 07): the pipeline runs in-process.',
            },
            {
              name: 'node:https',
              message: 'src/oplog is HTTP-free (task 07): the pipeline runs in-process.',
            },
            {
              name: 'node:http2',
              message: 'src/oplog is HTTP-free (task 07): the pipeline runs in-process.',
            },
          ],
          patterns: [
            {
              group: ['hono/*', '@hono/*'],
              message:
                'src/oplog is HTTP-free (task 07): no Hono in the pipeline; the route (task 16) calls in.',
            },
          ],
        },
      ],
    },
  },
);
