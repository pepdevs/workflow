import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ADAPTERS } from "../src/harnesses/index.ts";
import { launchOf, run, sessionStatus } from "../src/cli.ts";

test("Claude Code compaction summaries start notification turns", () => {
  const root = mkdtempSync("test/claude-compact-");
  try {
    const id = "00000000-0000-4000-8000-000000000001";
    const record = (uuid: string, at: string, content: string, extra: object = {}) =>
      JSON.stringify({ type: "user", sessionId: id, uuid, timestamp: at, message: { role: "user", content }, ...extra });
    mkdirSync(join(root, "project"));
    writeFileSync(
      join(root, "project", `${id}.jsonl`),
      [
        record("u1", "2002-02-14T10:00:00.000Z", "Add the chart."),
        record("u2", "2002-02-14T11:00:00.000Z", "This session is being continued from a previous conversation.", { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
        record("u3", "2002-02-14T11:05:00.000Z", "Merge it."),
      ].join("\n") + "\n",
    );
    const session = ADAPTERS.claude.load(id, [root]);
    assert.deepEqual(session.turns.map((t) => t.trigger), ["prompt", "notification", "prompt"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude Code records appended again count once", () => {
  const root = mkdtempSync("test/claude-repeat-");
  try {
    const id = "00000000-0000-4000-8000-000000000003";
    const record = (uuid: string, at: string, content: string) =>
      JSON.stringify({ type: "user", sessionId: id, uuid, timestamp: at, message: { role: "user", content } });
    const first = record("u1", "2002-02-14T10:00:00.000Z", "Add the chart.");
    const second = record("u2", "2002-02-14T10:05:00.000Z", "Merge it.");
    mkdirSync(join(root, "project"));
    writeFileSync(join(root, "project", `${id}.jsonl`), [first, second, first, second, record("u3", "2002-02-14T10:10:00.000Z", "Ship it.")].join("\n") + "\n");
    const session = ADAPTERS.claude.load(id, [root]);
    assert.deepEqual(session.turns.map((t) => t.id), ["u1", "u2", "u3"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude Code session logged in two project folders counts once from its longer log", () => {
  const root = mkdtempSync("test/claude-two-folders-");
  try {
    const id = "00000000-0000-4000-8000-000000000005";
    const record = (uuid: string, at: string, content: string) =>
      JSON.stringify({ type: "user", sessionId: id, uuid, timestamp: at, message: { role: "user", content } });
    const earlier = [record("u1", "2002-02-14T10:00:00.000Z", "Add the chart."), record("u2", "2002-02-14T10:05:00.000Z", "Merge it.")];
    const later = [...earlier, record("u3", "2002-02-14T10:10:00.000Z", "Ship it.")];
    const write = (folder: string, lines: string[]) => {
      mkdirSync(join(root, "claude", folder), { recursive: true });
      writeFileSync(join(root, "claude", folder, `${id}.jsonl`), lines.join("\n") + "\n");
    };
    write("a-worktree", earlier);
    write("b-repository", later);
    assert.deepEqual(ADAPTERS.claude.list([join(root, "claude")]).map((s) => [s.id, s.ref]), [[id, join(root, "claude", "b-repository", `${id}.jsonl`)]]);
    assert.deepEqual(ADAPTERS.claude.load(id, [join(root, "claude")]).turns.map((t) => t.id), ["u1", "u2", "u3"]);
    const prompts = JSON.parse(String(run(["prompts", "-d", "2002-02-14", "--root", root])));
    assert.deepEqual(prompts.sessions.map((s: any) => [s.session, s.prompts.length]), [[`claude:${id}`, 3]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude Code reads subagents only from the subagents folder itself, not its nested folders", () => {
  const root = mkdtempSync("test/claude-nested-subagent-");
  try {
    const id = "00000000-0000-4000-8000-000000000006";
    const record = (type: string, uuid: string, at: string, message: object) =>
      JSON.stringify({ type, sessionId: id, uuid, timestamp: at, message });
    const reply = (uuid: string, at: string, content: object[]) =>
      record("assistant", uuid, at, { id: `m-${uuid}`, model: "claude-opus-5", role: "assistant", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content });
    const project = join(root, "claude", "project");
    const subagents = join(project, id, "subagents");
    mkdirSync(join(subagents, "workflows", "wf_0001"), { recursive: true });
    writeFileSync(join(project, `${id}.jsonl`), [
      record("user", "u1", "2002-02-14T10:00:00.000Z", { role: "user", content: "Review the chart." }),
      reply("a1", "2002-02-14T10:00:01.000Z", [{ type: "tool_use", id: "t1", name: "Agent", input: { prompt: "Check the axis." } }]),
      record("user", "r1", "2002-02-14T10:00:09.000Z", { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] }),
    ].join("\n") + "\n");
    writeFileSync(join(subagents, "agent-a1.jsonl"), [
      record("user", "s1", "2002-02-14T10:00:02.000Z", { role: "user", content: "Check the axis." }),
      reply("s2", "2002-02-14T10:00:08.000Z", [{ type: "text", text: "Fine." }]),
    ].join("\n") + "\n");
    writeFileSync(join(subagents, "agent-a1.meta.json"), JSON.stringify({ agentType: "reviewer", toolUseId: "t1" }));
    writeFileSync(join(subagents, "workflows", "wf_0001", "journal.jsonl"), JSON.stringify({ type: "launched" }) + "\n");
    const session = ADAPTERS.claude.load(id, [join(root, "claude")]);
    assert.deepEqual(session.threads.map((t) => [t.id, t.agentType]), [[id, null], ["a1", "reviewer"]]);
    const detail = JSON.parse(String(run(["detail", "-d", "2002-02-14", "--root", root])));
    assert.deepEqual(detail.sessions.map((s: any) => s.subagents.map((a: any) => [a.id, a.startedAt])), [[["a1", "2002-02-14T10:00:02.000Z"]]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude Code web calls carry their query or URL and form chains", () => {
  const root = mkdtempSync("test/claude-web-");
  try {
    const id = "00000000-0000-4000-8000-000000000002";
    const base = { sessionId: id, cwd: "/fixture" };
    const prompt = JSON.stringify({ ...base, type: "user", uuid: "u0", timestamp: "2002-02-14T10:00:00.000Z", message: { role: "user", content: "Find the sqlite options." } });
    const use = (n: number, at: string, calls: [string, object][]) => JSON.stringify({
      ...base, type: "assistant", uuid: `a${n}`, timestamp: at,
      message: { id: `m${n}`, model: "claude-opus-5", role: "assistant", stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 }, content: calls.map(([name, input], i) => ({ type: "tool_use", id: `t${n}${i}`, name, input })) },
    });
    const result = (n: number, at: string, count = 1) => JSON.stringify({
      ...base, type: "user", uuid: `r${n}`, timestamp: at,
      message: { role: "user", content: Array.from({ length: count }, (_, i) => ({ type: "tool_result", tool_use_id: `t${n}${i}`, content: "results" })) },
    });
    mkdirSync(join(root, "claude", "project"), { recursive: true });
    writeFileSync(join(root, "claude", "project", `${id}.jsonl`), [
      prompt,
      use(1, "2002-02-14T10:00:01.000Z", [["WebSearch", { query: "node sqlite DatabaseSync options" }], ["WebSearch", { query: "bun sqlite" }]]),
      result(1, "2002-02-14T10:00:05.000Z", 2),
      use(2, "2002-02-14T10:00:06.000Z", [["WebSearch", { query: "node sqlite DatabaseSync options docs" }]]),
      result(2, "2002-02-14T10:00:09.000Z"),
      use(3, "2002-02-14T10:00:10.000Z", [["WebFetch", { url: "https://nodejs.org/api/sqlite.html", prompt: "options" }]]),
      result(3, "2002-02-14T10:00:12.000Z"),
      use(4, "2002-02-14T10:00:13.000Z", [["Bash", { command: "ls" }]]),
      result(4, "2002-02-14T10:00:14.000Z"),
      use(5, "2002-02-14T10:00:15.000Z", [["WebSearch", { query: "other topic" }]]),
      result(5, "2002-02-14T10:00:17.000Z"),
    ].join("\n") + "\n");
    const session = ADAPTERS.claude.load(id, [join(root, "claude")]);
    assert.deepEqual(session.toolCalls.map((t) => t.web), [
      { action: "search", target: "node sqlite DatabaseSync options" },
      { action: "search", target: "bun sqlite" },
      { action: "search", target: "node sqlite DatabaseSync options docs" },
      { action: "open", target: "https://nodejs.org/api/sqlite.html" },
      null,
      { action: "search", target: "other topic" },
    ]);
    const calls = JSON.parse(String(run(["web", "-d", "2002-02-14", "--json", "--root", root]))).calls;
    assert.deepEqual(calls.map((c: any) => [c.tool, c.chain, c.position]), [["WebSearch", 0, 0], ["WebSearch", 0, 1], ["WebSearch", 0, 2], ["WebFetch", 0, 3], ["WebSearch", 1, 0]]);
    assert.match(String(run(["web", "-d", "2002-02-14", "--root", root])), /claude\s+WebSearch\s+2\s+2\s+25%\s+25%\s+25%\s+50%\s+50%/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude Code state from the last turn matches the whole log", () => {
  const root = mkdtempSync("test/claude-last-turn-");
  try {
    const id = "00000000-0000-4000-8000-000000000004";
    const record = (type: string, uuid: string, at: string, message: object, extra: object = {}) =>
      JSON.stringify({ parentUuid: null, isSidechain: false, type, message, uuid, timestamp: at, cwd: "/work/app", sessionId: id, ...extra });
    const prompt = (uuid: string, at: string, content: string, extra: object = {}) => record("user", uuid, at, { role: "user", content }, extra);
    const use = (uuid: string, at: string, tool: string, command: string, stop = "tool_use") =>
      record("assistant", uuid, at, { model: "claude-opus-5", id: `m-${uuid}`, type: "message", role: "assistant", stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", id: tool, name: "Bash", input: { command } }] });
    const result = (uuid: string, at: string, tool: string) => record("user", uuid, at, { role: "user", content: [{ tool_use_id: tool, type: "tool_result", content: "ok" }] });
    const reply = (uuid: string, at: string) =>
      record("assistant", uuid, at, { model: "claude-opus-5", id: `m-${uuid}`, type: "message", role: "assistant", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "Done." }] });
    const lines = [
      prompt("p1", "2002-02-14T10:00:00.000Z", "[wf run skill=implement parent=claude:00000000-0000-4000-8000-000000000009]\nBuild it."),
      use("a1", "2002-02-14T10:00:01.000Z", "t-left-open", "npm run dev"),
      JSON.stringify({ type: "api-request-blob", sessionId: id, messages: [{ content: [{ type: "tool_use", id: "t-left-open" }] }, { content: [{ tool_use_id: "t-left-open", type: "tool_result" }] }] }),
      prompt("p2", "2002-02-14T10:05:00.000Z", "Test it."),
      result("r2", "2002-02-14T10:05:02.000Z", "t-early"),
      use("a2", "2002-02-14T10:05:01.000Z", "t-early", "npm test"),
      use("a3", "2002-02-14T10:05:03.000Z", "t-answered", "npm run lint"),
      result("r3", "2002-02-14T10:05:04.000Z", "t-answered"),
      reply("a4", "2002-02-14T10:05:05.000Z"),
      prompt("p3", "2002-02-14T10:20:00.000Z", "Ship it."),
      prompt("p4", "2002-02-14T10:10:00.000Z", "This session is being continued from a previous conversation.", { isCompactSummary: true }),
      use("a5", "2002-02-14T10:20:01.000Z", "t-last", "git push"),
    ];
    mkdirSync(join(root, "project"));
    const state = (at: number) => {
      const whole = ADAPTERS.claude.load(id, [root]);
      const window = ADAPTERS.claude.load(id, [root], { lastTurn: true });
      const pick = (s: typeof whole) => ({ launch: launchOf(s), cwd: s.cwd, ...sessionStatus(s, at), lastHourUsd: 0, context: null, model: null, flags: [], flagKinds: [] });
      assert.deepEqual(pick(window), pick(whole));
      return pick(window);
    };
    for (let n = 1; n <= lines.length; n++) {
      writeFileSync(join(root, "project", `${id}.jsonl`), lines.slice(0, n).join("\n") + "\n");
      for (const minutes of [21, 60]) state(Date.parse("2002-02-14T10:00:00.000Z") + minutes * 60_000);
    }
    const last = state(Date.parse("2002-02-14T10:21:00.000Z"));
    assert.deepEqual([last.launch?.skill, last.state, last.turnStartedAt, last.running], ["implement", "working", Date.parse("2002-02-14T10:20:00.000Z"), { name: "npm", startedAt: Date.parse("2002-02-14T10:00:01.000Z") }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Claude Code fixture state from the last turn matches the whole log", () => {
  for (const { id, updatedAt } of ADAPTERS.claude.list(["test/fixtures/claude"])) {
    const whole = ADAPTERS.claude.load(id, ["test/fixtures/claude"]);
    const window = ADAPTERS.claude.load(id, ["test/fixtures/claude"], { lastTurn: true });
    for (const at of [updatedAt, updatedAt + 3_600_000]) {
      const pick = (s: typeof whole) => ({ launch: launchOf(s), cwd: s.cwd, ...sessionStatus(s, at), lastHourUsd: 0, context: null, model: null, flags: [], flagKinds: [] });
      assert.deepEqual(pick(window), pick(whole));
    }
  }
});
