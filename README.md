# Bolusi

Offline-first software for a phone-repair franchise in West Papua, Indonesia.
Staff use shared, low-end phones with unreliable connectivity. Android and iOS
are supported targets; the interface uses Bahasa Indonesia and English.
The broader ambition is an ERP spanning repairs, stock, sales, finance and store
operations, growing from roughly 10 to 100 stores and eventually multi-tenant SaaS.

The repository holds a working product, not yet released: repairs, stock, purchasing,
POS, cash, payroll, bookkeeping, reports, chat and an AI assistant, on phones, a counter
PC app and a web back office that share one offline core.

## Start here

- [Development](docs/development.md): install, run, test, and troubleshoot.
- [Architecture](docs/architecture.md): implementation map and important limits.
- [Production server](docs/production.md): the VPS kit, deploys, backups and alerts.
- [State machines](docs/state-machines.md): every record's states, who moves it, and preset roles.
- [Product scope](docs/product-scope.md): what the owner agreed, one section per feature.
- [Product direction](docs/product-direction.md): the vision, later ideas and how to
  refine a scope before implementation.
- [Design guide](docs/design-guide.md) and [QA](docs/qa.md): the bar for screens and copy.
- [Earlier product discussions](docs/product-reference/README.md): detailed ideas
  across all twelve areas, preserved as proposals to revisit with the owner.
- [Claude Code Projects](docs/claude-projects.md): how the coding agents are set up.

## Repository map

| Location                                                                   | Purpose                                                                    |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `apps/mobile`                                                              | Expo / React Native app for Android and iOS                                |
| `apps/desktop`                                                             | Electron counter PC app (Windows)                                          |
| `apps/web`                                                                 | Web back office and the customer's repair status page                      |
| `apps/server`                                                              | Hono server: identity, sync, media, push, payments, AI                     |
| `packages/core`                                                            | Commands, permissions, signed operations, sync, projections                |
| `packages/device`                                                          | The offline core phones and PCs run: boot, sessions, sync, media queue     |
| `packages/modules`                                                         | Business modules: rules, commands, appliers, queries and screens           |
| `packages/db-client`, `packages/db-server`                                 | SQLite and PostgreSQL persistence and migrations                           |
| `packages/schemas`, `packages/i18n`                                        | Wire schemas, translations                                                 |
| `packages/ui`, `packages/ui-web`                                           | Phone components, PC and web components                                    |
| `packages/test-support`, `packages/harness`, `packages/sqlite-test-driver` | Fixtures, integration and chaos tests, Node stand-in for the native driver |
| `tooling`, `scripts`                                                       | Lint and build configuration, development utilities                        |

Older source comments cite numbered documents and tasks. They are history, not
instructions; `git show 06b063b:ai-docs/05-operation-log.md` opens one if a question
needs it.
