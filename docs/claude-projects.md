# Claude Code Projects

Bolusi is built by Claude Code cloud threads in a Project, coordinated from the project
chat. What an agent knows comes from four places:

| Place                | Holds                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `CLAUDE.md`          | Rules for anyone changing this repository. Every thread reads it                                                  |
| `docs/`              | Product agreements, architecture, commands, the design and QA bar                                                 |
| Project instructions | The owner's outcome and working preferences (Project settings, Memory)                                            |
| Project memory       | Decisions and pitfalls between threads. Every thread reads `MEMORY.md`; the notes it names are opened when needed |

Each rule lives in one place. A rule about the code goes in `CLAUDE.md` or `docs/`, so
it is reviewed with the code and reaches a clone outside the project.

Cloud threads load `CLAUDE.md`, `.claude/rules/` and the repository's skills, agents and
commands. They do not run hooks or read permissions, `env` or MCP servers from the
repository, so setup a thread needs belongs in a script it calls
([what threads load](https://code.claude.com/docs/en/claude-projects), checked 2026-12-21).

The model and effort for new threads are set in Project settings, General. When the
model changes, `/claude-api prompt-audit` lists instructions written for an older one.
