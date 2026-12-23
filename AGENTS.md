# Agent rules

Workflow reads local agent logs, derives a session model, and launches, lists, and stops sessions.
`README.md` maps the code; these rules state their reason and when to revisit them.

1. Read harness logs, processes, commands, and credentials only in `src/harnesses/`, one folder per harness, so each format change has one owner. `test/guards.test.ts` enforces this.
2. Derive results from logs and the archive on each run, so adapter fixes correct existing data. Revisit when `npm run check:real` read time exceeds 60 seconds.
3. Ask before adding a server, network upload, database, or cache; local reading keeps operational state on one machine. Node's compile cache is exempt: it holds compiled code keyed by source and Node version, never state. Provider and GitHub reads belong in `src/providers/`, enforced by guards. Revisit when another remote source is needed.
4. Keep the session tree as the model's core, with optional plans, issues, and launches, so other workflows need no schema replacement.
5. In tests, import only `src/harnesses/index.ts`, `src/catalog.ts`, `src/cli.ts`, and `src/check.ts`, so internal code can move. `test/guards.test.ts` enforces this.
6. Start behavior as a use case in `docs/use-cases.md`, regenerate its golden output, and add pure-function cases to the shared table, so tests prove operator questions.
7. Delete a removed use case's commands and golden files, so the command inventory remains accountable. The golden check enforces this.
8. Keep `npm run check` below ten seconds where practical, because pre-push feedback must stay usable. Revisit the checks when that warning appears.
9. Run the check through `.githooks/pre-push`, so local pushes validate the same artifact. Revisit when the project adopts another CI policy.
10. After changing `src/harnesses/`, `data/`, `src/catalog.ts`, or `src/model.ts`, run `npm run check:real` and report aggregate results; real logs reveal gaps absent from fixtures. Keep detailed output private.
11. Cut fixtures through `npm run fixtures`, then redact, pseudonymize, shift their timeline, and inspect the diff, because fixtures originate in private logs. `docs/fixtures.md` defines the proof.
12. Keep operator facts in local catalog overrides and public defaults in `data/`, so personal settings stay outside the source tree. Revisit when another configuration format is needed.
13. Keep approved publication files and binary checksums in `export-allowlist.json`, so a new file cannot bypass review. `scripts/public-check.py` enforces this.
14. Keep the operator's private terms in `~/.config/workflow/private-terms.json`, outside the tree, because this repository is public; the pre-push hook needs that file and scans tracked files and pushed commit messages, and `python3 scripts/public-check.py --text -` checks a pull request's text before it is posted. Revisit when a CI job holds the terms as a secret.
15. Format money columns with one decimal and durations as h:mm:ss through shared formatters; align columns and keep help descriptions short, so tables support visual inspection. Revisit when another output format needs different precision.

<!-- baseline:structure v4. Synced from pepdevs/baseline: edit the block there, then run baseline sync. -->
## Structure

`structure.toml` holds the zones, confined names, roots and exemptions. `baseline structure` checks them, and `baseline check` runs it.

- Run `baseline map` first to find where the checks, terms and other key things live, when `structure.toml` declares a `[map]`. Each slot names a file, a heading in one or a command, and `baseline check` resolves it.
- Import a zone's files from outside it only through its entry files (`[[zone]]`).
- Write a confined name only in the files its `[[confine]] only` allows; its `reason` says why.
- Delete dead code: imports from the roots in `[dead] entries` reach every source file, and another file imports every name a file other than a root exports.
- Keep the type checker on: each config in `[types] configs` sets `strict` and `noUncheckedIndexedAccess`, and source carries no `@ts-ignore`, `@ts-nocheck` or explicit `any`.
- Point every relative markdown link at a path that exists (`[links]`).
- Write no comments in TypeScript, JavaScript, Python or shell files, doc comments and docstrings included: put what a comment says in a name or the README, or delete it. A shebang and a comment that instructs a tool, such as `eslint-disable`, `@ts-expect-error`, `noqa`, `shellcheck` or a licence header, pass. This check always runs; `[comments] allow` adds patterns to what passes.
- List a file that cannot comply yet as an `[[exemption]]` with the `rule` it breaks, a reason and a removal date. An expired exemption fails `baseline check`.
<!-- /baseline:structure -->

<!-- baseline:git v1. Synced from pepdevs/baseline: edit the block there, then run baseline sync. -->
## Git

The pre-push hook runs `baseline gate --hook`, which refuses a push that breaks these rules and names the branch or commit. `[git]` in `gates.toml` changes the defaults.

- Branch as `<type>/<short-description>`, where `<type>` is a Conventional Commits type and the description uses lowercase letters, digits, dots, dashes and underscores. Branches Claude Code, Codex, Dependabot and Renovate name also pass. The hook checks a name when the push creates the branch.
- Write every commit subject as a Conventional Commit, `<type>(<scope>)!: <description>`, with the scope and `!` optional. Merge commits and commits already on the remote are not checked.
- Never push to `main`. Open one pull request per branch and squash-merge it, through `baseline merge <pr>` where the repository has `gates.toml`; the pull request title becomes the commit subject on `main`, so it is a Conventional Commit too.
<!-- /baseline:git -->

<!-- baseline:local-checks v4. Synced from pepdevs/baseline: edit the block there, then run baseline sync. -->
## Local checks

- Run `baseline` from the machine install. `.baseline-version` at the repository root names the version, such as `v0.7.0`, and the `baseline` launcher on `PATH` runs it; `baseline install` installs a version the machine lacks. Keep baseline out of `package.json`.
- Run `baseline check` and the repository's check from the tracked `.githooks/pre-push` hook. Set `core.hooksPath` to `.githooks` once per clone, with `npm run setup` where `package.json` has it and `git config core.hooksPath .githooks` elsewhere. A fresh worktree of a repository with dependencies installs them before its first push.
- With `gates.toml`, the hook runs `baseline gate --hook`: a pushed commit that already holds a receipt for the hook's tier passes at once, so a push after a passed tier runs nothing again.
- Call `baseline` only from the hook, gates and a shell on a machine that installed it, never from a script CI or an image build runs. Baseline is private and those hosts have no install, so they run the repository's code checks alone.
- When an edit hook reports a problem in the file just written, fix it before the next edit.
- Run checks and gates in the foreground and read their last line. They block until they pass or fail, so a background run polled with `sleep` only adds waiting.
- Fix a failing check and push again through the hook. `--no-verify` or `core.hooksPath=/dev/null` hides the failure.
- Run tests and checks in GitHub Actions only on `workflow_dispatch`: the hook already gates each push, and private repositories pay for Actions minutes.
<!-- /baseline:local-checks -->
