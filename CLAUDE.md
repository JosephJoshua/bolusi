# Bolusi

Offline-first ERP for a phone-repair franchise in West Papua, Indonesia. Staff share
low-end phones and one counter PC per store, often without internet or power, and some
never finished primary school. Mistakes here lose real money and stock.

## Where things are

Open what the task needs; none of these is required reading for every task.

- `README.md`: repository map. `docs/development.md`: commands, and what a cloud
  container needs.
- `docs/architecture.md`: data flow, invariants, and "Adding a module or change type".
  Read that section before adding an op type, rule, projection or module.
- `docs/product-scope.md`: what the owner agreed, one section per feature. It is long:
  list its headings and read the sections you touch. A later dated agreement wins.
- `docs/state-machines.md`: every record's states and who moves it.
- `docs/design-guide.md` and `docs/qa.md`: read both before UI or copy work. They set
  the bar and the checks a screen must pass.
- `docs/product-direction.md`, `docs/product-reference/`: the vision and older ideas.
  They are proposals; a "Must" there is not an approval.

## How to work

- For a new product scope, settle the consequential choices with the owner first: the
  real workflow, exceptions, permissions, offline behaviour, and what makes it
  acceptable. Recommend simpler options. Record the agreement briefly in
  `docs/product-scope.md`, then build it. Routine fixes need no discussion.
- Code, migrations and executed tests show what exists. Memory and docs can be behind.
- Reuse shared code before adding an abstraction, and keep a change to what was asked.
- When a mistake can recur, make it impossible (types, `defineModule`, file layout) or
  add a `bolusi/*` lint rule in `tooling/eslint`. Comments say what the code does now;
  lint refuses deferral notes, so fix the gap or report it.
- A bug fix comes with a test that fails without it. Test tenant isolation,
  authorization, operation integrity, offline recovery, money and stock directly.
- Run the checks that cover your change. Report what ran, what failed and what you
  could not verify.
- Match review to risk (owner, 2026-12-22). Money, stock, permissions and sync get
  separate passes for security, logic and design; a small change gets one. Every UI
  change gets the screenshot critique in `docs/qa.md`.
- Other threads work in this repository at the same time. Keep to your own branch and
  leave changes you did not make.
- Ask before a deployment, a change or deletion of production data, or anything sent to
  people outside the project. The repository is public: no secrets, customer data or
  store data in code, PRs or logs.

## Commits, PRs and migrations

- Commit messages and PR titles are Conventional Commits in English: one line, no body
  or trailers, no em dashes, for example `fix(sales): keep the cart after a restart`.
- PR bodies are short: what changed for the user, why, and what was checked.
- Migrations (`packages/db-server/migrations`, `packages/db-client/src/migrations`) must
  run in number order. Just before merging, renumber yours to follow the highest on
  main and let CI run again.
