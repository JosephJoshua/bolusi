// Workspace packages a test uses in compiled form (`dist`), loaded by Node itself instead of being
// transformed by Vite again for every run: loading them was more than half of the suites' work.
//
// A package belongs here only when nothing in it needs Vite: no aliased `react-native`, no module a
// test mocks, no TypeScript loaded at run time (db-server's migrations, and so the server and the
// harness, which run them).
const compiled = (packages: readonly string[]): RegExp =>
  new RegExp(`/packages/(?:${packages.join('|')})/dist/`);

const PLAIN = [
  'schemas',
  'i18n',
  'core',
  'db-client',
  'sqlite-test-driver',
  'node-sqlite',
  'test-support',
];

/** For the suites that alias `react-native`: `modules`, `ui` and `device` go through Vite. */
export const loadCompiled = { deps: { external: [compiled(PLAIN)] } };

/** For the suites with no React Native: the feature modules and the PC's components too. */
export const loadCompiledModules = {
  deps: { external: [compiled([...PLAIN, 'modules', 'ui-web', 'device'])] },
};
