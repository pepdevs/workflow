# Workflow

`wf` reads the logs of six coding agents into one session model: Codex, Claude Code, Pi, Grok Build,
OpenCode and GitHub Copilot. It shows what is running, what it cost and which model to use next. It
launches and stops sessions in every harness except Copilot.

![wf status: five sessions in four harnesses, one stuck on a repeated command](docs/images/status.svg)

`wf status` lists live sessions with the sessions an orchestrator launched indented under it. A
session is stuck after 10 minutes without an event or 30 minutes in one tool. A flag names the
pattern.

## Ask it

**What did plan 12 cost?** Every launched session carries its skill and plan.

![wf plan 12: cost by skill and by session](docs/images/plan.svg)

**Where did the money go?**

![wf cost: one root turn split by token type](docs/images/cost.svg)

**Which model should build next?** Your preferred list sets the order. Exhausted plans and the model
that wrote the work move to the bottom. The last line is the command that launches the first route.

![wf route implement: seven routes ranked, two limited](docs/images/route.svg)

**How large is this repository?** `wf repo [directory] [commit]` counts the committed files, lines
and tokens per category: code, test, test data, docs, instructions, data and config. Instructions
are the text agents read as rules: the top-level `AGENTS.md`, `CLAUDE.md`, `SYSTEM.md`,
`CONTEXT.md` and `POLICIES.md`, `docs/runbooks/`, skill folders, `.claude/` and `.agents/`. `--json`
prints the categories and total as one document for another tool to keep.

The images are real `wf` output over invented sessions. `npm run showcase` regenerates them.

## How it works

```mermaid
flowchart LR
  logs["Agent logs<br/>Codex, Claude Code, Pi,<br/>Grok Build, OpenCode, Copilot"] --> model["One session model<br/>threads, turns, model calls,<br/>tool calls, costs"]
  model --> read["Read<br/>status, cost, plan"]
  model --> choose["Choose<br/>route, models, usage"]
  providers["Provider usage<br/>and GitHub reviews"] --> choose
  choose --> act["Act<br/>run, stop"]
```

## Install

```sh
git clone https://github.com/pepdevs/workflow.git && cd workflow
npm ci --omit=dev && npm run setup
wf help
```

Node.js 24 or newer. `--omit=dev` skips the check tools, which come from a private repository. [Install and configure](docs/install.md) covers local catalogs, storage and
checks.

## Delegate skill

Keep a long task running until its report exists, with at most four fresh sessions:

```sh
wf run codex <model> -i task.md -k security-audit -p <worktree> --write --done-file REPORT.md --max-attempts 4
```

Each continuation gets the same task and a short note to continue the saved work. Each attempt
prints its session id and cost. The check runs before launch and after each attempt, relative to
`-p`. Use `--done-command 'test -f REPORT.md && test -f findings.json'` for a shell check instead.
A passing check exits 0; exhausting the attempts exits non-zero. Without a check, `wf run` runs one session.

Start a Claude session you follow from the phone, and return at once:

```sh
wf run claude <model> -i task.md -r implement -p <worktree> --remote-control --name "workflow plan 0017" --max-runtime 43200
```

It runs in auto mode with Remote Control on, in its own user unit `wf-<id>.service`, and prints its
session id and Remote Control URL. The prompt on the phone starts with the task: the launch facts go to
a record in the archive. `-p` must be a folder Claude Code trusts, such as a worktree of a trusted
checkout; `wf run` refuses any other. `wf stop <id>` stops the unit, even before the session logs its
prompt; a session can run it on itself.

`--add-dir <dir>`, repeatable, gives a Claude or Codex session another folder to read, such as a private
folder outside the worktree; `wf run` refuses it for other harnesses.

[`skills/delegate`](skills/delegate/SKILL.md) teaches an agent to route, launch, watch and check
sessions through `wf`. Install it with the [Skills CLI](https://github.com/vercel-labs/skills), and
its companions from [pepdevs/skills](https://github.com/pepdevs/skills):

```sh
npx --yes skills@1.7.2 add pepdevs/workflow --skill delegate --agent codex --global --copy --yes
```

## Code

| Path | Owns |
| --- | --- |
| `src/cli.ts` | Argument parsing, dispatch, and the entry points tests import |
| `src/commands/` | One file per use case, help and shared formatting |
| `src/harnesses/` | One folder per agent: its logs, credentials, processes, launch commands and fixture cutter. `index.ts` is the only way in; `common/` holds the archive, redaction, process and launch helpers |
| `src/providers/` | Provider usage and GitHub reads, and the readings kept on disk |
| `src/repos/` | Local Git trees: repository identity, categories, token and size counts, merged changes |
| `src/model.ts`, `src/facts.ts` | The session tree and the facts derived from it |
| `src/catalog.ts` | Local catalog overrides, bundled defaults from `data/`, shared classifications |
| `src/check.ts` | `npm run check:real`: loads live sessions and counts where the model breaks |
| `data/` | Public prices, thresholds, web tool backends and neutral defaults |
| `test/` | Golden, adapter, guard and table tests. `config/`, `archive/` and `invented/` hold invented inputs, `fixtures/`, `fixture-variants/` and `job-fixtures/` redacted logs, `golden/` the expected output |
| `scripts/` | Check, setup, fixture cutting and pseudonymization, README images, the public audit |
| `skills/delegate/` | The agent skill that drives `wf` |
| `export-allowlist.json` | Every published file, its mode and binary fingerprints |

A command runs in four steps: `src/cli.ts` picks one function in `src/commands/`; that function
loads sessions through `src/harnesses/index.ts`; facts and catalogs add costs, routes, thresholds
and plans, and `src/providers/` adds provider usage; the command prints text or JSON.

| Harness | Live logs |
| --- | --- |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl`, subagents in `<session>/subagents/` |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`; a subagent's file names its parent thread |
| Copilot | `~/.copilot/session-state/<session>/events.jsonl`, subagent events in the same file |
| Grok Build | `~/.grok/sessions/`, one folder per session under its URL-encoded working directory |
| OpenCode | `~/.local/share/opencode/opencode.db`, opened read-only |
| Pi | `~/.pi/agent/sessions/--<cwd>--/<start time>_<session>.jsonl` |

- New behaviour starts as a use case in `docs/use-cases.md` and a command file. Agent formats stay
  in their harness folder, external reads in `src/providers/`, operator data in local catalogs. A
  new top-level file or public resource gets an entry in `export-allowlist.json`.
- Each JSON document carries a `schema` number, such as `EXPORT_SCHEMA`. Raise it when a field
  changes meaning or goes away; consumers check it before reading.
- `scripts/test-config.ts` points `WORKFLOW_CONFIG_DIR` and `WORKFLOW_ARCHIVE` at `test/config/`
  and `test/archive/`, so tests never read the operator's catalogs or archive.

## More

- [Use cases](docs/use-cases.md): each question, the command that answers it, and its output.
- [Configuration](docs/configuration.md): prices, plans, routes and repositories.
- [Fixtures](docs/fixtures.md): how the test logs were redacted.
- [AGENTS.md](AGENTS.md) holds the editing rules.

[MIT](LICENSE)
