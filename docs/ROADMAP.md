# Roadmap

Direction, not a promise: no dates, and priorities may change. The [issue tracker](https://github.com/planispan/planispan/issues) is the source of truth; labels `priority: P0`–`P3` set the order (see [CONTRIBUTING.md](CONTRIBUTING.md#labels)).

## Where to help

Contributions are welcome, from code to tests, translations and trying the app on your computer.

- [Good first issues](https://github.com/planispan/planispan/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22): small and self-contained. Start here.
- [Help wanted](https://github.com/planispan/planispan/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22): open to anyone.
- [Open bugs](https://github.com/planispan/planispan/issues?q=is%3Aissue+is%3Aopen+label%3Abug)

No coding needed: [#813](https://github.com/planispan/planispan/issues/813) asks for people to test the desktop app on Windows and Linux.

## Next (P2)

| Issue                                                     | Work                                            |
| --------------------------------------------------------- | ----------------------------------------------- |
| [#801](https://github.com/planispan/planispan/issues/801) | Measure a room with one click                   |
| [#802](https://github.com/planispan/planispan/issues/802) | Export measurements as editable PDF annotations |
| [#814](https://github.com/planispan/planispan/issues/814) | Add and remove points on existing measurements  |
| [#815](https://github.com/planispan/planispan/issues/815) | Find similar symbols across all pages           |
| [#816](https://github.com/planispan/planispan/issues/816) | Search text inside the plan                     |
| [#823](https://github.com/planispan/planispan/issues/823) | Non-Latin text in the annotated PDF             |

## Design first

These need an agreed approach before any code. Share ideas on the issue.

| Issue                                                     | Work                           |
| --------------------------------------------------------- | ------------------------------ |
| [#804](https://github.com/planispan/planispan/issues/804) | Local MCP server for AI agents |
| [#805](https://github.com/planispan/planispan/issues/805) | Open DXF drawings              |
| [#820](https://github.com/planispan/planispan/issues/820) | Arcs in polylines and polygons |

## Later (P3)

UI translations ([#231](https://github.com/planispan/planispan/issues/231)), starting with Spanish, and the rest of the [P3 issues](https://github.com/planispan/planispan/issues?q=is%3Aissue+is%3Aopen+label%3A%22priority%3A+P3%22). Except for the design-first ones, they can be picked up at any time; the priority only says what the maintainer does first.

## What to expect

- A first reply to issues and pull requests within about a week.
- Data loss, wrong measurements and security problems are fixed first and released as soon as they are ready.
- Other changes are released together, about once a month when there is something to release.
- New ideas are welcome. Open an issue and describe the task you need to do.

## Principles

- Plans stay in the browser: no uploads, no accounts.
- Performance budgets and golden tests are contracts; see [PERFORMANCE.md](PERFORMANCE.md).
- Project files stay backward compatible; schema changes ship with a migration.

## Get involved

Comment on the issue you pick before starting, so that two people do not do the same work. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [ARCHITECTURE.md](ARCHITECTURE.md). Propose ideas in [Discussions](https://github.com/planispan/planispan/discussions) or open an issue. Contributors can be listed in [CREDITS.md](CREDITS.md).
