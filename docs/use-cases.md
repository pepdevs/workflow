# Use cases

Each use case is a question the operator asks about agent sessions, and the command that answers it. Code exists to answer these questions. `test/golden.test.ts` reads this file:

- Each command with `<session>` runs on every fixture, and its output is compared with `test/golden/<use case id>-<harness>.txt`.
- Each command over every session runs on all fixtures together, and its output is compared with `test/golden/<use case id>.txt`.
- A CLI command that no use case names fails the test. Delete the command, or add the use case it serves.
- A golden file that no use case produces fails the test. Removing a use case removes its golden files.

`wf` stands for `node src/cli.ts`, which `npm run setup` installs as `wf`.
CLI text removes terminal escape sequences and cursor controls before printing log-derived values.
Provider JSON bodies stop at 256 KiB; installed-harness login and rate-limit output stops at 1 MiB.

## uc-18 Repository size

How large is a committed repository by category, folder and file? The report counts tracked regular files, non-blank lines, `o200k` tokens and markdown characters. It shows test lines as a share of code lines. A directory reads HEAD. `-d` sets folder depth, and `-n` sets the number of largest files.

Instructions are the text agents are instructed by: the top-level `AGENTS.md`, `CLAUDE.md`, `SYSTEM.md`, `CONTEXT.md` and `POLICIES.md`, everything under `docs/runbooks/`, every `SKILL.md` and every file of a folder that holds one, and everything under `.claude/` and `.agents/`. A binary file is never instructions, and a test or test data path stays in its category. Other markdown is docs.

```
wf repo <repo> -d 2 -n 20
```

## uc-24 Repository size as JSON

How large is a repository at a commit, in a form another tool can keep each hour? `wf repo --json` prints one JSON document: `schema`, `directory` (the repository's absolute root), `commit` (the full SHA read) and, per category and in `total`, `files`, `lines` and `tokens` as plain integers. Every category is present, zero when empty, and the categories sum to the total. `-d` and `-n` do not apply. A missing directory or commit exits non-zero with the error on stderr.

```
wf repo <repo> origin/HEAD --json
```

## uc-9 Find a session

Which sessions ran in a time window, in which harnesses, with which models, at what cost and in which directory? Each row carries the shortest unique id prefix, which every per-session command accepts in place of a harness and full id, and its role: the skill `wf run` launched it for, or orchestrator when it launched other sessions. Linked Grok Build children appear inside their parent, like Claude Code and Codex subagents. A child without an explicit spawn link remains a separate row. `-k` keeps one role. `wf help ls` lists the filters.

With `--size`, each row shows code and docs tokens at its starting commit. Estimated commits carry `est.`; missing evidence shows `unknown`.

```
wf ls
wf ls codex claude -d2002-02-14..2002-03-15 -c0.1 -s cost
wf ls -k implement -d 2002-02-14..
wf ls codex -d 2002-02-14.. --size
```

## uc-10 What runs now

Which sessions are running now, what is each one doing, and which are stuck or spiralling? Each session with a log change in the last hour shows its state, time since its last event, the running tool, cost in the last hour, flags for repeated commands (a bare `sleep` waits and does not count), failing tools, cost rate, context above the 200k budget and repeated compactions, and the pid of the harness process. The header lists running sessions and their states, then sessions ended without a process, then hidden finished sessions. Sessions started by `wf run` follow the session that launched them, indented, with their skill. Subagents still running follow their session, indented, with skill `agent`, their name, model, state, running tool and cost. A session whose logs show an open turn but whose process is gone is ended and shows `-` in the `running` column. An idle session without a process has finished and is hidden. `-a` evaluates the logs as they were at an earlier time, without processes and keeps the historical output. `--json` prints the same sessions as one document for a launcher that acts on a session's state: each with its harness, id, skill, launching session, directory, state, pids, last event, quiet seconds, open turn start and running tool, and no title or prompt text.

```
wf status
wf status -a 2002-03-02T05:00 -w 30d
wf status -a 2002-03-02T05:00 -w 30d --json
```

## uc-11 Stop a session

Stop a session that is stuck or spiralling. `stop` sends SIGTERM to the harness process that writes the session and to the tools it runs, and waits up to 10 seconds for them to exit. A session `wf run --remote-control` started runs in `wf-<id>.service`: `stop` stops that unit without waiting, which ends the session, its terminal and its tools, so a session can run `wf stop` on itself. A session stuck before its first prompt has no log to find: given its full id, `stop` stops its active unit and says the session logged no prompt. A prefix stops no unit. It has no golden file because it reads and signals live processes; `test/golden/uc-11-unlogged.txt` proves the unit stop with fake units.

```
wf stop <session>
```

## uc-15 Models per skill

Which model does best at which skill, at what cost? Sessions are grouped by skill, harness and model: how many finished their last turn, and median cost, time and peak context, with the count that went over the 200k budget. Implement builds split into one row per harness, model and peak-context band. S is under 60,000 tokens, M is from 60,000 to under 120,000, and L is from 120,000 through the 200k budget. A peak above the budget is an over-budget row. The S and M bounds are in `data/thresholds.json`. Each implement row shows judged, passed and blocked counts and the pass rate, PASS divided by PASS plus CHANGES. Other skills keep one row per harness and model. Each session uses the earliest valid evaluation at the PR and full head SHA in its result link. Only sessions launched with `wf run` count, each for the skill it was launched with, under the model with most calls in its root thread. A session a person started counts for no skill, whatever skills it loaded. With custom log roots or an unavailable GitHub read, the table retains its local columns and reports missing verdicts.

Turn aggregates contribute their reported calls to model selection and routes. Their context observations carry `est.` and do not assign an exact implement size band or budget count. Missing observations show `unknown`.

With `--size`, each row shows the median code and docs tokens at its sessions' starting commits and the measured count out of all sessions in that row. Unknown sizes stay out of the median; a row without a measurement shows `unknown`. A median containing estimated sizes carries `est.`.

```
wf models -d 2002-02-14..
wf models -k clarify -d 2002-02-14..
wf models -k implement -d 2002-03-05.. --size
```

## uc-17 What a plan cost

What did building a plan cost, split into the orchestrator, builders, evaluators and critics? `wf run --plan <owner/repo>#<number>` writes the plan into the launch line or launch record, and an orchestrating session passes it on every launch. `wf plan` totals the sessions that name the plan, per skill, and lists each with its harness, main model, cost, time and pull request. The sessions that launched them follow as orchestrators, outside the total, because an orchestrator session also holds work outside the plan. A plan number without a repo matches that number in every repo. Sessions launched before the marker carried a plan do not count. The fixture logs hold no plan marker; the invented launch record in `test/archive/` names plan 7 for the Claude fixture.

```
wf plan 7 -d 2002-02-14..
```

## uc-20 Agent practice as JSON

How do I work with agents, day by day, in a form another tool can keep? `wf export` prints one JSON document for the range: a row per UTC day, harness, model, skill and repository, with sessions, tokens by type (uncached input, cache read, cache write and output, which includes reasoning), cost in USD and wall seconds, then the totals. `schema` rises when a field changes meaning or goes away, and `range` gives the window's bounds, with `null` for an open end.

- A session counts once, on the UTC day it started, under the model with most turn calls in its root thread, with the wall time of its root turns. Tokens and cost follow each call's model, so a subagent on another model adds a row with zero sessions.
- `skill` is the skill `wf run` launched the session with, `orchestrator` when it launched other sessions, or `null` for a session a person started.
- `repository` is a name without owner or path, from the first source that names one: the launch header, the repository URL the harness logged at start (Codex, Copilot), the catalog clone whose worktree or worktree glob in `data/repos.json` holds the directory, then the Git origin or main checkout of the directory or, once it is removed, of its nearest parent that remains. A session reports the same repository after its worktree is removed when a logged URL or catalog glob covers it, or when the worktree lay inside its checkout, as Claude Code's `.claude/worktrees/` does. Otherwise `repository` is `null`, as for a directory outside any repository. Custom log roots skip the Git reads. A catalog entry's `formerly` lists the names its repository had before a rename, each with the time it changed, so a session that started before that time reports the entry's repository. Its `includes` lists other repositories, by name without owner, whose sessions report the entry's repository.
- `model` is `null` for a placeholder a harness writes when its log names no model, such as Pi's `compaction` or Codex's `unknown`. Its tokens still count, so the token totals hold. A session with no model call takes the model its root turns name, as Grok Build logs at turn start; a session that ended before any reply, such as a local `/clear` in Claude Code or a launch stopped before the first answer, counts under `null`.
- One model has one name: OpenRouter's vendor prefix is dropped, so OpenCode's `x-ai/grok-4.6` and Pi's `grok-4.6` share a row. A prefix that names no vendor, such as `stealth/`, stays.
- Cost and estimated compaction tokens follow `wf summary`. `costUsd` is `null` for a row whose model has no list price in `data/prices.json` and no positive charge from the harness, such as an OpenRouter stealth model, which OpenRouter serves at $0. The totals add the priced rows, and `unpricedRows` counts the others. The document holds no prompt, reply, file content, path or credential.

```
wf export -d 2002-02-14..2002-03-15
```

## uc-21 Prompts as JSON

What did I ask agents, session by session, in a form another tool can keep? `wf prompts` prints one JSON document with the sessions active in the range, each with its prompts. A tool that stores it can replace each session it carries, so a long session refreshes. `schema` rises when a field changes meaning or goes away, and `range` gives the window's bounds, with `null` for an open end.

- A session prints when it started in the range or one of its root turns started in it, always whole. A session that runs for days prints with every day it was active.
- Each session has `session` (`<harness>:<id>`), `day` (the UTC day it started), `startedAt`, `parent` (`<harness>:<id>` of the session that launched it with `wf run`, or `null`), `harness`, `repository`, `skill`, `model`, `costUsd` and `tokens`, as `wf export` derives them. `costUsd` adds the priced calls, and `unpricedCalls` counts the others. `tokens` holds the measured tokens of every call in the session, subagents included, by type as in `wf export`; estimated compaction tokens stay out. A session without a prompt prints with `prompts: []`.
- A prompt is a root turn with trigger `prompt`; command, notification and agent turns stay out. A Claude Code compaction summary is a notification turn. A Claude Code prompt sent as content blocks counts like a plain one: `text` leaves out the reminders the harness adds, and a prompt of pictures alone reads `[Image]`. Each has `turn` (the turn id, unique within the session), `at`, `model` (the model with most calls in the turn, or the model the turn names), `outcome`, `costUsd`, `unpricedCalls`, `launch` and `text`.
- A prompt's cost covers its turn and the subagents its tool calls spawned. Each call counts in one prompt: a subagent a later turn resumed counts its later calls there. Prompt costs sum to at most the session's cost, because command and notification turns and calls outside any turn belong to no prompt. `costUsd` is `null` when Grok Build or Copilot logged no usage for the turn.
- `launch` is `true` for the first turn of a session `wf run` launched, by its launch line or launch record: the launching agent wrote it.
- Each session also has `branches`, the Git branches its logs name in order of first appearance: every record's branch for Claude Code, the branch at start for Codex and Copilot, then the branches its shell commands, subagents included, create or push (`git checkout -b`, `git switch -c`, `git worktree add -b`, `git push` to `origin`, `gh pr create --head`). A detached `HEAD` names no branch. `flags` lists the first time the repeated-command and failed-tool rules of `wf status` (uc-10) fired at any point in the session, with `kind`, `at` and `detail`. Each prompt has `endedAt`, when its turn ended, or `null` while it is open.
- The document holds prompt text and no reply, file content or credential.

```
wf prompts -d 2002-02-14..2002-03-15
```

## uc-25 One session over time as JSON

What happened inside each session, turn by turn and tool by tool, in a form a tool that draws one session over time can keep? `wf detail` prints one JSON document with the sessions `wf prompts` selects for the range, each whole. `schema` rises when a field changes meaning or goes away, and `range` gives the window's bounds, with `null` for an open end. Times are ISO 8601 in UTC, as in `wf prompts`.

- Each session has `session` (`<harness>:<id>`, as `wf prompts` prints it), `harness`, `startedAt`, `effort` (the effort most root-thread calls used, or `null` when the log names none) and `contextLimit` (the context window in tokens the log names for the root thread's model: Codex and Grok Build log one; otherwise `null`).
- `turns` lists the root turns in order. Each has `index` (from 1, as `wf turns` numbers them), `id` (the `turn` of `wf prompts`, so a prompt joins its turn), `trigger` (`prompt`, `command`, `notification` or `agent_message`), `startedAt`, `endedAt`, `outcome`, `costUsd` and `unpricedCalls`, as `wf prompts` derives a prompt's cost: the turn's calls and those of the subagents it spawned, each call in one turn.
- `subagents` lists each subagent thread, nested ones included: `id`, `type` (the agent type the harness logged, or `null`), `model` (the model with most calls in the thread), `startedAt` and `endedAt` (its first and last event), `costUsd` and `unpricedCalls` of its own calls, and `turn`: the index of the root turn whose tool call started it, through its parent subagent when nested, or else the latest root turn started by its first event.
- `tools` lists every tool call of the root thread and of subagents in order of start: `startedAt`, `durationMs` (`null` while open), `category`, `name`, `failed`, `thread` (`main`, or the subagent's `id`) and `turn`: the root turn's index, the turn that started the subagent for a subagent's call, or `null` outside any turn.
- `context` lists the root thread's context after each model call: `at` and `tokens` (uncached input, cache read and cache write). A Grok Build or Copilot turn aggregate gives its one observation.
- `compactions` lists the root thread's compactions: `at`, `trigger`, `before` and `after` in tokens, `null` when the log does not give them. Codex logs no trigger, so it reads `unknown`; `before` is the context after the last call and `after` the size Codex reports next. A thread forked from a compacted one does not count the compaction it inherits.
- The document holds no prompt text, reply, tool input or output, path or credential. `test/golden/uc-25-invented.txt` holds an invented Claude Code session with two subagents, one failed tool call and one compaction.

```
wf detail -d 2002-02-14..2002-03-15
```

## uc-26 A session as a digest

What was each session doing, step by step, in a form an agent can read in one pass to name the jobs that repeat? `wf digest` prints plain text for the sessions `wf prompts` selects, 14 days by default, each whole and in order of start. A session opens with one line (`session`, `repository`, `skill`, `model`, `started`, `time`, `steps`, `tokens`, as `wf export` derives them), its `branches` as `wf prompts` lists them, and `ask`, the first line of its first prompt cut at 200 characters.

- Each step is one tool call a model made, in order of start: its number, start as the time since the session began, duration, thread (`main`, or the subagent's type), category, result (`ok` or `FAILED`), what it ran, its tokens and its purpose.
- What it ran is the program of a shell command, after a leading `cd`, with up to two plain words after it, as in `git push`, or a tool's name with the file it used, as in `Read app.ts`. A word with a quote, `$`, `=`, `@`, a URL or a flag ends it. The command's other text, its output, the reply and every path above the file's name stay out.
- Tokens are the uncached input, cache read, cache write and output of the model call that issued the step, shared equally among the steps that call issued; for Grok Build and Copilot, the turn's, shared among the turn's steps. `-` marks a step with no call before it.
- Its purpose is the description the agent wrote with the call, such as `Run the tests`, cut at 160 characters. `-` marks a call without one.
- The digest holds the first line of each prompt and each description, so it stays on the machine that wrote it. `test/golden/uc-26.txt` holds the invented fixtures' digest, and `test/golden/uc-26-invented.txt` an invented Claude Code session whose command output and text are checked to be absent.

```
wf digest -d 2002-02-14..
```

## uc-22 Merged changes and the lines still theirs

Did the work hold? `wf changes` prints one JSON document with each branch merged into a clone's default branch in the range, as the clone last fetched it. A change is the commits one branch brought in by a merge commit: GitHub's `Merge pull request #N from owner/branch`, or git's `Merge branch 'name'`. Clones default to the repository catalog; named directories replace it.

- Each change has `repository` (the origin's name, or the catalog entry that includes it), `pullRequest` (the GitHub URL, or `null` for a local merge), `branch`, `mergedAt`, `merge` (the merge commit), `commits` (the branch's commit count) and `added`: the lines the branch added or changed since its merge base, by `wf repo` category. Lock files and binary files are left out.
- `surviving` counts, per category, the added lines that `git blame -w` on the default branch still credits to the branch's commits at `reworkAt`, `reworkDays` (`data/thresholds.json`, 14) after the merge. It is `null` while `reworkAt` lies ahead. A file moved or deleted since keeps none of its lines.
- `schema` rises when a field changes meaning or goes away, and `range` gives the window's bounds.

```
wf changes -d 2002-02-14.. <clone>
```

## uc-23 Web searches and whether they found it

Which web tools do agents use in each harness, which search runs behind each, and how often did an agent search again before it acted on the results? `wf web` counts the web calls that started in the range per harness tool: sessions, searches, pages opened, finds inside a page, other actions and the share that failed. The backend comes from `data/web-backends.json`, with each entry's source; a tool without an entry shows `unknown`.

- A chain is the web calls in a row in one thread and turn. Any other tool call by the model ends it. A chain belongs to the tool of its first search; a chain without a search stays out of the second table.
- Per search tool: chains, the median searches per chain, and the share of searches that ran in parallel (started before the search before them returned, as Claude Code batches them), that were made again once the search before returned, and that reworded an earlier search of their chain, sharing at least `rephraseOverlap` of their words. Then the chains with `longChain` searches or more, and the chains that opened a page or searched inside one. Both thresholds are in `data/thresholds.json`.
- Codex logs one `web_search` tool for searches, pages opened and finds; its other actions name no query. Grok Build's backend search names its query only when it completes.
- `--json` prints one document with `schema`, `range` and `calls`, oldest first. Each call has `session`, `at`, `harness`, `tool`, `backend`, `action`, `target` (the query, URL or pattern, or `null`), `status`, `chain` and `position` within it. The document holds the queries and URLs agents sent, and no result text.

```
wf web -d 2002-02-14..
wf web -d 2002-02-14.. --json
```

## uc-14 Plan usage now

How much of each plan's limit windows is used right now, including use outside these logs, and am I on pace to use each weekly limit up before it resets? Weekly windows show by default with the time to reset, points ahead or behind an even burn to 100%, and the share per day that uses the rest; `-w 5h` or `-w all` shows other windows, and a plan without the chosen window says so. Each provider reports its plan's windows through the login a harness already holds: Codex CLI's app-server, Pi's openai-codex, zai and xai logins, and Claude Code's claude.ai login, which a short headless `claude` call refreshes when it is within 30 minutes of expiry. SuperGrok appears once for both Grok Build and Pi calls. With `--value`, each weekly row also shows the API-equivalent cost of the logged calls since the window started, that cost over the share used as the value of a full window, and a month of full windows as a multiple of the plan's price. A source that fails names the reason, and the other plans still print. `--json` prints every window of every plan as one document with `schema`, `at` and `plans`; each plan has `provider`, `plan`, `error` and `windows`, and each window has `window`, `minutes`, `usedPercent`, `resetsAt`, `pace` and `perDay`, with `null` where the provider reported none. Reset countdowns use right-aligned h:mm:ss, including zero for a reset that has passed and `-` for an unknown reset. `test/golden/uc-14.txt` proves the table with synthetic provider readings; the golden check makes no network calls.

```
wf usage
wf usage -w all
wf usage --value
wf usage --json
```

## uc-13 Choose a model for a skill

Which harness and model should run this skill now? The skill's ordered list in `data/routes.json`, or its default list, supplies routes even without recent calls. Each list entry names a valid `<harness> <model>` route; Pi and OpenCode models include a provider prefix. Routes seen in the window also appear; retired models do not. `reservedPlans` lists subscription names excluded from every skill, including configured and log-derived routes, regardless of headroom. A reserved plan remains available through an explicit `wf run`. Plans with headroom rank before exhausted plans. Within that standing, a route using an author's exact model follows other routes. Listed routes on plans more than `paceMargin` points ahead of weekly pace follow listed routes within the margin; routes within the margin keep list order. A plan without a 7-day provider reading counts as within the margin, and its pace shows as unknown. Unlisted routes follow listed routes. A plan ranks before per-token billing, then the most-used route breaks ties. Headroom comes from providers (`wf usage`) or logs, marked `(logs)`. The table shows pace beside used percentage, plus list position, calls, and judged counts and pass rates for implement. Grok Build uses `grok-4.6` and Pi uses `xai/grok-4.6`; both routes share their plan's headroom and disappear when that plan is reserved. Pass rate does not change the order. An unavailable verdict read reports missing verdicts. The last line is the `wf run` command for the first route. An empty list with no sessions prints `No routes found in this window.` without a run command.

```
wf route critique -d 2002-02-14.. -x claude-opus-5
wf route implement -d 2002-02-14..
```

## uc-12 Run a skill with another model

Run a skill such as critique with a chosen model in the harness that suits it, in a fresh session, and get its reply, session id and cost. Read mode allows reading tools only; `--write` turns every permission check off, so the caller passes a worktree with `-p`. Claude read mode limits available built-in tools to `Read,Grep,Glob,WebFetch,WebSearch` and excludes configured MCP servers. Grok Build read mode allows `read_file`, `list_dir` and `grep` under plan permission mode. Grok Build write mode approves tool calls without prompting. `-r <role>` records a role, such as implement, that has no installed skill, and leaves out the line telling the session to use that skill. `wf run` records the skill or role, the launching session and, with `--plan`, the plan in the first line of the prompt, which `wf status` and `wf summary` read back. The same line records `repo=<owner/name>` from the effective directory's `origin` and `commit=<full HEAD sha>` when each is available. Grok Build exposes its launching session as `GROK_SESSION_ID` to tools.

How can a long task continue until its report exists or its validation passes? Pair `--max-attempts <count>` with either `--done-file <path>` or `--done-command <shell command>`. The count includes the first session. The check runs before launching and after every attempt, in the `-p` directory. A file check requires a regular file; a command check passes on exit 0 through `sh -c`. A passing check exits 0 even when the harness failed. Otherwise, each fresh session gets the original task and a short note naming the previous session and attempt. Work stays in the same directory. Each attempt reports its session id, cost and reply; exhaustion exits non-zero. Without a done check, one session runs as usual. `test/golden/uc-12.txt` proves the loop with a fake harness.

How can a launcher start a Claude session the operator follows from the phone, and not wait for it? `--remote-control --name <name>` starts an interactive Claude Code session with Remote Control on, named `<name>` on claude.ai/code and the phone. It runs `claude --rc --no-chrome --name <name> --session-id <id> --model <model> --permission-mode auto` under `script`, which gives it a terminal, in the transient user unit `wf-<id>.service` (`systemd-run --user`), in the `-p` directory with the caller's environment less any harness session variable and token login, so the stored login starts it. Auto mode answers permission requests in place of `--write`; a request it holds waits in the session, where the operator answers it over Remote Control. `--max-runtime <seconds>` sets the unit's `RuntimeMaxSec`. The operator reads the prompt on the phone, so it starts with the task, after the skill line with `-k`, and carries no launch line. `wf run` writes the same facts to the launch record `<archive>/launches/claude/<id>.json`, owner-only, before the unit starts. Every command that reads the launch line reads the record of a session without one, so `wf models`, `wf route`, `wf plan` and `wf status` count the session as any `wf run` session. `wf run` returns once the session's log holds its first prompt, up to 60 seconds, then waits up to 30 seconds more for Remote Control to connect, and prints the session id, unit and Remote Control URL. It exits non-zero when the unit cannot start or no prompt is logged in time. It takes no done check and starts only Claude sessions. Claude Code asks to trust a folder before an interactive session starts there, and the session would wait at that dialog. `wf run` refuses, before any unit starts, a `-p` directory that neither it nor a folder above it has trusted in Claude Code's `~/.claude.json`, such as a fresh folder under `/tmp`; a worktree of a trusted checkout starts. `wf run` reads the trust and never changes it. `test/golden/uc-12-remote.txt` proves the start, the record and the refusal with a fake unit.

How can a launcher give a session a folder outside its working directory, such as the private folder that holds its prompt text and captures? `--add-dir <dir>`, repeatable, passes each folder to the session as an added directory, which the session reads without a permission request. Claude Code (`--add-dir`, headless or with `--remote-control`) and Codex (`codex exec --add-dir`) take it; `wf run` refuses the flag for every other harness, and for a folder that does not exist, before it starts anything. A relative folder counts from the directory `wf run` started in. `test/golden/uc-12-remote.txt` proves the refusals and that the folder reaches the unit's command.

```
wf run <harness> <model> -i <task file> -k <skill>
wf run claude <model> -i <task file> -r implement -p <worktree> --plan <owner/repo>#<number> --add-dir <dir> --remote-control --name "<repo> plan NNNN" --max-runtime 43200
wf run <harness> <model> -i <task file> -k <skill> -p <worktree> --write --done-file REPORT.md --max-attempts 4
wf run <harness> <model> -i <task file> -k <skill> -p <worktree> --write --done-command 'test -f REPORT.md && test -f findings.json' --max-attempts 4
```

## uc-1 Session at a glance

Which repository and starting commit did this session use? `wf summary` shows the launch header, harness SHA, or estimated branch commit as its source. Catalog worktree globs identify sessions from removed worktrees. Missing evidence appears as `unknown`. Custom log roots use only their logs and the archive's launch records.

With `--size`, the summary shows code and docs tokens beside the repository and commit. Estimated commits carry `est.`; missing evidence shows `unknown`.

What did this session do, what did it cost, what went wrong, and which PR and head did it publish? Threads, turns, calls, models, measured tokens, peak context against the 200k budget, computed against reported cost, time split, skills, incidents and an optional result link. Claude Code job ids and unique prefixes resolve to their transcript; unknown and ambiguous ids report an error. Claude compactions show their trigger, tokens before and after, and a price marked `est.` based on cache-read input and output rates. Their estimated tokens stay out of the measured token totals and context cost share; Pi and OpenCode compaction usage stays in both. Grok Build compactions show recorded tokens before and after with an unreported charge; they do not add a model call. Grok Build sessions without usage or turn timing show those measures as unknown. A result link comes from a valid schema-1 `workflow-result` marker in the last root assistant reply. If that reply contains several markers, the last marker decides; an invalid last marker leaves the session unlinked. A blocked result may have no PR or head.

Grok Build children join their parent through recorded session IDs and spawning tool calls. Resumed children contribute inherited calls and tools once. Missing child logs appear as incomplete coverage in incidents; displayed totals cover the available logs. Historical status includes active child threads.

For turn aggregates, calls means the reported call count. The context line shows a timestamped estimate or `unknown`. Cost is the list price in `data/prices.json`, marked `est.`: each model's tokens are priced at its average call, so summed input never triggers the long-context rate. The harness's reported charge shows beside it; Grok Build reports its own rate card for `-build` models, a fraction of list price. Summed input stays in token totals and never becomes context.

GitHub Copilot CLI sessions are read only: workflow neither launches, stops nor watches them, and they carry no plan usage or routes. Copilot reports usage per agent and model only when a session shuts down, so each thread has one turn aggregate, in its turn when the thread has one turn and outside any turn otherwise, and a session still running or ended by a crash shows no usage. Copilot's models have no list price, so the cost is the charge Copilot reports in AI credits of one US cent. Copilot compactions show tokens before and after with an unreported charge.

```
wf summary <session>
wf summary <session> --size
```

## uc-2 Cost over the life of a session

Which turns, token types, models, subagents and calls made this session expensive? Subagent cost counts in the turn that spawned it. The most expensive calls mark estimated Claude compaction prices with `est.`.

Turn aggregates split their list price by token type like single calls, and show the reported charge as one amount only when a model has no list price.

```
wf cost <session>
```

## uc-3 What started each turn

Which prompt, command or notification started each turn, and which models, skills and subagents did the turn use, at what cost and with what outcome?

```
wf turns <session>
```

## uc-4 Where tool calls go

Which tool and shell categories does the agent use, how often do they fail, how long do they take, and which shell programs run most?

```
wf tools <session>
```

## uc-5 Where turn time goes

How much of each turn is the model, tools, subagents, and waiting on the person, and how long does the person take between turns?

Model time for a turn aggregate uses its reported API duration. Root-turn wall time uses turn endpoints. Durations use h:mm:ss, with hours continuing past 24 and numeric columns right-aligned.

How fast does each thread's model answer? A speed table gives one row per thread, the root first and subagents labelled as in uc-19: the model with most calls, calls, output tokens, model time, output tokens per second of model time, and the p50, p95 and longest call. Model time includes the wait for the first token, so the rate is end-to-end throughput. A call's duration runs from its logged start to its end. Copilot reports usage per thread only at shutdown, so a Copilot session without a shutdown has no rows, and its call durations run from each `assistant.turn_start` to that call's last `assistant.message`. They include retries and stalls the reported API duration leaves out, so the longest call can exceed the model time. A Grok Build turn aggregate gives a call duration only when it holds one call. Compaction calls stay out. `-` marks a measure the log does not keep.

```
wf time <session>
```

## uc-19 Files a session read

Which files did the session read, in which turns, how many reads repeated a file the same thread had already read, how many came after a compaction, which skill and instruction files did each thread read, and which reads were largest? Each table gives the lines and words a read returned beside its tokens, without the line numbers a read tool adds; a read of several files splits them equally, and `-` marks a count the log does not keep. Threads show as `root`, or as the subagent's agent type, such as `code-review`, or `subagent` when the harness logs no type; subagents that share a label are numbered in logged order. Tokens are estimated from result characters with the ratio in `data/thresholds.json`, and the header gives the root thread's read tokens as a share of its peak context. Paths inside the session directory show relative to it, a home folder on Linux, macOS or Windows shows as `~`, and a prefix shows as its alias: `$skills` and `$session` for the folders each harness names, or an alias kept in `data/paths.json`. The header names the prefix behind each alias used. `-a` lists every file.

```
wf files <session>
```

## uc-6 Keep sessions after harnesses delete logs

Codex, Claude Code, Pi, Grok Build and GitHub Copilot CLI can delete old logs. Copy them to the archive so every command still answers for old sessions and Grok Build subagents. New archive directories use mode 0700; copied files use mode 0600 from creation. Claude Code can log one session under two project folders, such as a repository's and a worktree's, and the archive keeps both; every command reads that session once, from its larger root log and that log's subagents, because the smaller log is an earlier copy of it. `npm run check:real` runs it on real logs; it has no golden file.

```
wf archive
```

## uc-7 Value from each subscription

What do my plans cost me each month, when does each bill next, and how much of each plan have I used? Which plan gives the most usage per euro, and what did each plan and model cost since a moment? Plans and their prices are in `data/subscriptions.json`. Billing figures are in euros, with USD plans converted at `usdPerEur`; API-equivalent costs stay in dollars. Money shows one decimal, including cost per 1%, with prices right-aligned. Time until the next bill uses h:mm:ss.

- By default, the plans running at the latest call or reading: the monthly price, the next billing date and the time to it, the API-equivalent use of the current billing period, its multiplier over the price, and the current weekly window's share used and reset time. A total row sums the prices and the use.
- `--history`: per plan, the logged use against the price paid, so an underused plan scores low, and the value of a full weekly limit with a month of them against the price. The gap between the two multipliers is the plan left unused. Limit hits show which plans capped the work. Then per billing period, the same use against the price, one row per month, ended plans included.
- `--weeks`: per weekly window, newest first: the share used and its cost, counted from the window's start, so plans compare across a plan change. Codex logs report the share used; Claude Code logs report only limit hits, which count as 100%; `wf usage` and `wf route` record every provider's share in a readings file, and a window seen in the logs and the file counts once. A provider that resets a window early ends the old one where the new one starts. The fixtures carry a readings file with an example subscription week below its limit.
- `--weeks --json`: the same weekly windows as one JSON document for Overview's quota history, oldest first, with `schema`, `range` and `weeks`; each week has `plan`, `provider`, `start`, `resetsAt`, `lastReadingAt`, `usedPercent` and `costUsd`. A window whose readings never rose shows 0%, so an unused week stays visible, unless a later window started before its reset: a provider reports an idle window's reset a week after each reading until use starts it.
- `--models`: per plan and model, calls that ended in the range, each plan's row totalling its models, and providers without a plan paid per token. A range bound with a time of day, UTC unless it carries an offset, gives the spend since a weekly reset.
- `-d` narrows the `--history`, `--weeks` and `--models` tables.
- `-s N` lists instead each rise of N points within a limit window, with its cost, cost per 1%, multiplier and the model that spent most of it, so the operator sees whether an allowance holds within a week and whether it follows the model.

```
wf subscriptions
wf subscriptions --history
wf subscriptions --weeks
wf subscriptions --weeks --json
wf subscriptions --models -d2002-02-23T08:00+02:00..
wf subscriptions -s 5
```
